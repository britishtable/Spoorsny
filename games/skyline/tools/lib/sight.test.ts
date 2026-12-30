import { describe, expect, it } from 'vitest';
import { bearing, BENT, castRay, clearLine, distance, highestBeyond, lift, sight, sightHeight, travel, turn, type Ground } from './sight';
import { gridGround, pxX, pxY, type Grid } from './ground';
import { isOpenSea, landCeiling } from './coast';

/** Ground from a rule in metres east and north of a place at 20°E 34°S, on the archives' own grid. */
function made(rule: (e: number, n: number) => number, half = 700): ReturnType<typeof gridGround> {
  const w = half * 2, ox = Math.floor(pxX(20)) - half, oy = Math.floor(pxY(-34)) - half, z = new Float32Array(w * w), cell = 111195 * Math.cos((34 * Math.PI) / 180) * (360 / (256 * 4096));
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) z[j * w + i] = rule((i - half + 0.5) * cell, (half - 0.5 - j) * cell);
  return gridGround({ ox, oy, w, h: w, z } satisfies Grid);
}
const AT: [number, number] = [20, -34];
const eye = (h: number) => ({ lon: AT[0], lat: AT[1], h });
/** A cone of a given height, `d` metres off on a bearing. */
const cone = (d: number, az: number, h: number, wide = 900) => (e: number, n: number) => Math.max(0, h * (1 - Math.hypot(e - d * Math.sin((az * Math.PI) / 180), n - d * Math.cos((az * Math.PI) / 180)) / wide));

describe('directions', () => {
  it('goes out and comes back', () => {
    for (const az of [0, 37, 90, 181, 300]) for (const d of [500, 20000, 90000]) {
      const p = travel(AT, az, d);
      expect(distance(AT, p)).toBeCloseTo(d, 1);
      expect(Math.abs(turn(bearing(AT, p), az))).toBeLessThan(1e-6);
    }
  });
  it('knows real distances and bearings', () => {
    // Lion's Head to Devil's Peak: about 5.2 km, east-south-east.
    expect(distance([18.38914, -33.93504], [18.44039, -33.95461])).toBeCloseTo(5203, -2);
    expect(bearing([18.38914, -33.93504], [18.44039, -33.95461])).toBeGreaterThan(105);
    expect(bearing([18.38914, -33.93504], [18.44039, -33.95461])).toBeLessThan(120);
  });
});

describe("the earth's curve and the bending of light", () => {
  it('puts the sea horizon where the tables do', () => {
    // From 100 m up, with ordinary refraction, the horizon is about 38 km off and 0.30° below level.
    const flat: Ground = { height: () => 0, ceiling: () => 0 }, r = castRay(flat, eye(100), 90);
    expect(r.d.at(-1)! / 1000).toBeGreaterThan(36); expect(r.d.at(-1)! / 1000).toBeLessThan(40);
    expect(r.el.at(-1)!).toBeCloseTo((-Math.sqrt((2 * 100) / BENT) * 180) / Math.PI, 3);
  });
  it('drops a far hill by d² / 2R', () => {
    // At 50 km a hill as high as the eye looks 0.196° low: 171 m, less than the 196 m of an earth without air.
    const drop = Math.tan((-lift(500, 500, 50000) * Math.PI) / 180) * 50000;
    expect(drop).toBeCloseTo(50000 ** 2 / (2 * BENT), 0); expect(drop).toBeGreaterThan(165); expect(drop).toBeLessThan(175);
  });
  it('turns a sight line back into the height it came from', () => {
    for (const h of [0, 340, 2100]) for (const d of [900, 14000, 70000]) expect(sightHeight(350, lift(350, h, d), d)).toBeCloseTo(h, 3);
  });
  it('hides a hill behind the bulge of the sea, and shows a taller one', () => {
    const low = made(cone(20000, 60, 20)), high = made(cone(20000, 60, 60)), at = travel(AT, 60, 20000);
    // From 1.7 m the horizon is 5 km off, and at 20 km some 14 m are hidden: 20 m less the slope just shows, 10 m does not.
    expect(sight(made(cone(20000, 60, 10)), eye(1.7), at, 10).seen).toBe(false);
    expect(sight(high, eye(1.7), at, 59).seen).toBe(true);
    expect(low.height(...at)).toBeGreaterThan(17);
  });
});

describe('what stands in front of what', () => {
  const far = cone(12000, 90, 900), at = travel(AT, 90, 12000);
  it('sees a summit over lower ground and not through higher', () => {
    // Eye at 300 m, summit near 900 m and 12 km: at the wall's near side, 5.8 km, the line is at about 580 m.
    const wall = (h: number) => made((e, n) => Math.max(far(e, n), Math.abs(e - 6000) < 200 ? h : 0));
    for (const [h, seen] of [[500, true], [565, true], [600, false], [800, false]] as const) {
      const g = wall(h), top = g.height(...at), s = sight(g, eye(300), at, top);
      expect(s.seen, `a wall of ${h} m`).toBe(seen);
      expect(clearLine(g, eye(300), at, top)).toBe(seen);
      if (seen) expect(s.clear).toBeCloseTo(sightHeight(300, s.el, 5800) - h, -1);
    }
  });
  it('gives the same skyline with and without the shortcut over low ground', () => {
    const g = made((e, n) => Math.max(far(e, n), cone(5000, 80, 400)(e, n), cone(19000, 95, 1500)(e, n))), slow: Ground = { height: g.height, ceiling: g.ceiling };
    for (let az = 60; az < 120; az += 1.7) {
      const a = castRay(g, eye(120), az), b = castRay(slow, eye(120), az);
      expect(Math.abs(a.el.at(-1)! - b.el.at(-1)!)).toBeLessThan(0.02);
    }
  });
  it('does not call a shoulder with rising ground behind it a crest', () => {
    const g = made((e) => (e > 3000 ? Math.min(900, (e - 3000) * 0.4) : 0)), p = travel(AT, 90, 4000);
    expect(sight(g, eye(50), p, g.height(...p)).crest).toBe(false);
  });
});

describe('the edge of the known ground', () => {
  const land = made(cone(6000, 0, 700), 260), edgeEast = castRay(land, eye(100), 90);
  it('stops where the heights stop, on land', () => {
    expect(edgeEast.edge).toBeLessThan(9000);
    expect(highestBeyond(land, eye(100), 90, edgeEast.edge)).toBeGreaterThan(edgeEast.el.at(-1)!);
  });
  it('trusts a skyline only when nothing that could be out there would show above it', () => {
    const near = made(cone(1500, 0, 1400, 1300), 260), r = castRay(near, eye(100), 0);
    expect(r.edge).toBeLessThan(9000);
    expect(r.el.at(-1)!).toBeGreaterThan(highestBeyond(near, eye(100), 0, r.edge));
  });
  it('knows open sea from land, erring to land', () => {
    for (const [name, lon, lat] of [['Cape Point', 18.497, -34.357], ['Cape Hangklip', 18.83, -34.387], ['Danger Point', 19.3, -34.63], ['Quoin Point', 19.64, -34.78], ['Cape Agulhas', 20.0, -34.833], ['Robberg', 23.41, -34.106],
      ['Cape St Francis', 24.84, -34.21], ['Cape Recife', 25.7, -34.03], ['Bird Island', 26.29, -33.84], ['Durban Bluff', 31.06, -29.87], ['Robben Island', 18.37, -33.8], ['Dassen Island', 18.09, -33.42], ['Cape Columbine', 17.84, -32.83], ['Karbonkelberg', 18.32, -34.04]] as const)
      expect(isOpenSea(lon, lat), name).toBe(false);
    for (const [lon, lat] of [[18.1, -34.2], [17.0, -34.0], [18.4, -34.7], [26, -35], [32.5, -30], [11.3, -39.5]]) expect(isOpenSea(lon, lat), `${lon} ${lat}`).toBe(true);
  });
  it('puts the ceiling above every listed peak in the region it guards', () => {
    expect(landCeiling(19.67, -33.38)).toBeGreaterThan(2249); expect(landCeiling(29.27, -29.47)).toBeGreaterThan(3482); expect(landCeiling(30.2, -25.1)).toBeGreaterThan(2331);
  });
});
