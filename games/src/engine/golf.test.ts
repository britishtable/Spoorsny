import { describe, expect, it } from 'vitest';
import { makeGrid, walk, fastest, expand, play, solve, snapToPath, grade, parOf, starsOf, blockedAt, type Pt } from './golf';

/** A grid from a height function and a ground function. 30 m cells. */
function grid(w: number, h: number, z: (x: number, y: number) => number, ground: (x: number, y: number) => number = () => 0) {
  const zs = new Float32Array(w * h), gs = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { zs[y * w + x] = z(x, y); gs[y * w + x] = ground(x, y); }
  return makeGrid(w, h, 30, zs, gs);
}
const flat = () => 100;

describe('walking', () => {
  it('crosses level unmapped ground at 70% of 5 km/h', () => {
    const r = walk(grid(60, 20, flat), [[5, 10], [45, 10]]);
    expect(r.stopped).toBeNull();
    expect(r.m).toBeCloseTo(1200, 0);
    // Tobler on the level is 6*exp(-0.175) = 5.04 km/h; unmapped ground takes 0.7 of it.
    expect(r.min).toBeCloseTo(1200 / ((5.037 * 0.7 * 1000) / 60), 1);
    expect(r.up).toBe(0);
  });
  it('is faster on a path', () => {
    const g = grid(60, 20, flat, (_x, y) => (y === 10 ? 1 : 0));
    expect(walk(g, [[5, 10], [45, 10]]).min).toBeLessThan(walk(g, [[5, 5], [45, 5]]).min * 0.75);
  });
  it('is stopped by a cliff, and says how steep', () => {
    // A wall: 60 m up over one 30 m cell, twice over.
    const g = grid(60, 20, (x) => (x < 30 ? 100 : 220));
    const r = walk(g, [[5, 10], [45, 10]]);
    expect(r.stopped?.why).toBe('cliff');
    expect(r.stopped!.degrees).toBeGreaterThan(42);
    expect(r.samples[r.samples.length - 1].x).toBeLessThan(30);
  });
  it('a path carries you up ground that is a cliff beside it', () => {
    const g = grid(60, 20, (x) => (x < 30 ? 100 : 220), (_x, y) => (y === 10 ? 1 : 0));
    expect(walk(g, [[5, 10], [45, 10]]).stopped).toBeNull();
    expect(blockedAt(g, 30, 5)).toBe('cliff');
    expect(blockedAt(g, 30, 10)).toBeNull();
  });
  it('is stopped by a river and by the sea, and slowed by a stream', () => {
    const river = grid(60, 20, flat, (x) => (x === 30 ? 2 << 4 : 0));
    expect(walk(river, [[5, 10], [45, 10]]).stopped?.why).toBe('water');
    const sea = grid(60, 20, (x) => Math.max(0, 100 - Math.max(0, x - 15) * 4)); // a beach, down to the water at x = 40
    expect(walk(sea, [[5, 10], [55, 10]]).stopped?.why).toBe('sea');
    const stream = grid(60, 20, flat, (x) => (x === 30 ? 1 << 4 : 0));
    expect(walk(stream, [[5, 10], [45, 10]]).min).toBeGreaterThan(walk(grid(60, 20, flat), [[5, 10], [45, 10]]).min);
  });
  it('charges ten metres of energy for every metre climbed, and nothing for coming down', () => {
    const slope = grid(60, 20, (x) => 100 + x * 3); // 3 m up per 30 m cell
    const up = walk(slope, [[5, 10], [45, 10]]), down = walk(slope, [[45, 10], [5, 10]]);
    expect(up.effort).toBeCloseTo(1200 + 10 * 120, -1);
    expect(down.effort).toBeCloseTo(1200, -1);
  });
});

describe('finding lines', () => {
  // A wall across the grid with one gap, six cells wide, near the top.
  const wall = grid(60, 30, (x, y) => (x >= 28 && x <= 31 && (y < 3 || y > 8) ? 400 : 100));
  it('goes round a wall through its gap', () => {
    const f = fastest(wall, [10, 20], [50, 20])!;
    expect(f).not.toBeNull();
    expect(f.path.some(([x, y]) => x === 30 && y >= 3 && y <= 8)).toBe(true);
    expect(walk(wall, f.path).stopped).toBeNull();
  });
  it('agrees with the walker about what a line costs', () => {
    const f = fastest(wall, [10, 20], [50, 20])!;
    expect(walk(wall, f.path).min).toBeCloseTo(f.cost, 6);
  });
  it('follows a path between two pins that sit on it, when that is quicker', () => {
    // An L-shaped path of 75 cells; straight between its ends is 54 cells of rough ground.
    const L = (rough: number) => grid(60, 40, flat, (x, y) => ((y === 5 && x >= 5 && x <= 50) || (x === 50 && y >= 5 && y <= 35) ? 1 : rough << 1));
    // Through wood (45% speed) the path wins, and the line turns the corner.
    const wood = expand(L(1), [[5, 5], [50, 35]]);
    expect(wood.length).toBeGreaterThan(50);
    expect(wood.some(([x, y]) => x >= 49 && y <= 6)).toBe(true); // it went to the corner
    expect(walk(L(1), wood).stopped).toBeNull();
    // Over rock (85%) straight is quicker: the hiker is not made to follow a slower path.
    expect(expand(L(3), [[5, 5], [50, 35]])).toEqual([[5, 5], [50, 35]]);
    expect(snapToPath(L(1), [6.4, 6.2])).toEqual([6, 5]);
    expect(snapToPath(L(1), [20, 20])).toBeNull();
  });
});

describe('a hole', () => {
  const wall = grid(60, 30, (x, y) => (x >= 28 && x <= 31 && (y < 3 || y > 8) ? 400 : 100));
  const hole = { a: [10, 20] as Pt, b: [50, 20] as Pt, pins: 3 };
  it('the straight line cliffs out and the setter finds a way', () => {
    expect(play(wall, hole, []).outcome).toBe('cliff');
    const ref = solve(wall, hole)!;
    expect(ref).not.toBeNull();
    expect(ref.pins.length).toBeGreaterThan(0);
    expect(ref.pins.length).toBeLessThanOrEqual(3);
    const again = play(wall, hole, ref.pins);
    expect(again.outcome).toBe('home');
    expect(again.min).toBeCloseTo(ref.min, 9);
    // Within a fifth of the free-drawn best.
    expect(ref.min).toBeLessThan(fastest(wall, hole.a, hole.b)!.cost * 1.2);
  });
  it('a beacon must be passed', () => {
    const g = grid(60, 30, flat);
    const h = { a: [10, 15] as Pt, b: [50, 15] as Pt, pins: 2, beacons: [[30, 5] as Pt] };
    expect(play(g, h, []).outcome).toBe('missed');
    expect(play(g, h, [[30, 5]]).outcome).toBe('home');
    expect(solve(g, h)!.pins).toContainEqual([30, 5]);
  });
  it('an energy budget ends the walk where the energy does', () => {
    const slope = grid(60, 20, (x) => 100 + x * 3);
    const r = play(slope, { a: [5, 10], b: [45, 10], pins: 0, budget: 1200 }, []);
    expect(r.outcome).toBe('spent');
    expect(r.samples[r.samples.length - 1].x).toBeLessThan(30);
  });
});

describe('scoring', () => {
  it('par is the setter and a tenth, in whole minutes', () => {
    expect(parOf(40)).toBe(44);
    expect(parOf(41.2)).toBe(46);
  });
  it('grades against the setter', () => {
    expect(grade(39, 40)).toBe('ace');
    expect(grade(40.5, 40)).toBe('birdie');
    expect(grade(43.9, 40)).toBe('par');
    expect(grade(48, 40)).toBe('bogey');
    expect(grade(58, 40)).toBe('double');
    expect(grade(80, 40)).toBe('long');
    expect([starsOf('ace'), starsOf('par'), starsOf('long')]).toEqual([3, 2, 1]);
  });
});
