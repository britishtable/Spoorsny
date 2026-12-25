import { describe, expect, it } from 'vitest';
import { wayThrough } from './way-through';

// Metres east and north of a point at the equator, so a figure in a test is the figure on the ground.
const M = 1 / 111194.9;
const line = (...pts: [number, number][]) => pts.map(([x, y]) => [x * M, y * M]);
/** A straight line with a vertex every 100 m, as an OSM way has them where others meet it. */
const run = ([ax, ay]: [number, number], [bx, by]: [number, number]) => {
  const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 100));
  return line(...Array.from({ length: n + 1 }, (_, i): [number, number] => [ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n]));
};
const lengthM = (c: number[][]) => c.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - c[i][0], p[1] - c[i][1]) / M, 0);
const got = (...pieces: number[][][]) => {
  const w = wayThrough(pieces);
  // To the nearest 100 m: the first few metres of a side path lie on the junction.
  return { legs: w.legs.map((l) => Math.round(lengthM(l))), sideM: Math.round(w.sideM / 100) * 100 };
};

describe('wayThrough', () => {
  const main = run([0, 0], [2000, 0]);

  it('is one line for two pieces that meet end to end, whichever way each is drawn', () => {
    expect(got(main, run([3000, 0], [2000, 0]))).toEqual({ legs: [3000], sideM: 0 });
    expect(got(main, run([-1000, 0], [0, 0]))).toEqual({ legs: [3000], sideM: 0 });
  });
  it('carries on along a piece the end runs into, by the arm that goes on, not the one that doubles back', () => {
    // The piece joined runs 1.4 km back beside the main line and 500 m on.
    const beside = [...run([500, 50], [1800, 50]), ...run([2000, 0], [2500, 0])];
    const w = got(main, beside);
    expect(w.legs).toEqual([2500]);
    expect(w.sideM).toBe(1400);
  });
  it('leaves a stub past the junction as a side path', () =>
    expect(got(main, run([1900, 0], [1900, -1000]))).toEqual({ legs: [2900], sideM: 100 }));
  it('takes the longest way where three arms meet, and counts the shortest arm as a side path', () =>
    expect(got(main, run([1200, 0], [1200, 1500]))).toEqual({ legs: [2700], sideM: 800 }));
  it('a branch shorter than what is left of the line is a side path', () =>
    expect(got(main, run([1000, 0], [1000, 500]))).toEqual({ legs: [2000], sideM: 500 }));
  it('another way between two points of the line is a side path, never added on', () =>
    expect(got(main, line([500, 0], [500, 400], [1500, 400], [1500, 0]))).toEqual({ legs: [2000], sideM: 1800 }));
  it('a loop is a loop: a path that leaves it is a side path', () => {
    const loop = [...run([0, 0], [1000, 0]), ...run([1000, 100], [1000, 1000]), ...run([900, 1000], [0, 1000]), ...run([0, 900], [0, 0])];
    expect(got(loop, run([0, 0], [-700, 0]))).toEqual({ legs: [4000], sideM: 700 });
  });
  it('does not count ground drawn twice', () => {
    expect(got(main, run([500, 5], [1500, 5]))).toEqual({ legs: [2000], sideM: 0 });
    expect(got(main, [...run([1000, 0], [2000, 0]), ...run([2100, 0], [2500, 0])])).toEqual({ legs: [2500], sideM: 0 });
  });
  it('a gap makes two legs, each the longest way through its own pieces, the longest first', () => {
    const w = got(run([2200, 0], [3000, 0]), main, run([3000, 0], [3500, 0]), run([2600, 0], [2600, 200]));
    expect(w).toEqual({ legs: [2000, 1300], sideM: 200 });
  });
  it("runs the way its longest piece does, whichever end is carried on", () =>
    expect(wayThrough([main, run([-1000, 0], [0, 0])]).legs[0][0][0]).toBeLessThan(0));
  it('keeps the heights', () => {
    const w = wayThrough([[[0, 0, 5], [2000 * M, 0, 9]], [[2000 * M, 0, 9], [3000 * M, 0, 20]]]);
    expect(w.legs).toEqual([[[0, 0, 5], [2000 * M, 0, 9], [3000 * M, 0, 20]]]);
  });
});
