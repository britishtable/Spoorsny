import { describe, expect, it } from 'vitest';
import type { Point3 } from '../map/profile';
import { fromEllipsoid, heightNow, heightOnLine, lineHeights, phoneHeight, type HeightReading } from './height';

/** North along a meridian, a point every ~111 m, climbing 10 m a point from 500 m. */
const coords = Array.from({ length: 11 }, (_, i): Point3 => [18.4, -34 + i * 0.001, 500 + i * 10]);
const line = lineHeights({ source: 'route', coords });
const said = (...m: number[]): HeightReading[] => m.map((heightM, i) => ({ at: i * 10_000, accuracy: 8, heightM }));

describe('the height the hiker is at', () => {
  it("is the line's own on the line, whatever the phone says", () => {
    expect(heightNow(line, 556, said(900, 900, 900))).toBeCloseTo(550, 0);
  });
  it("is the phone's off the line, and on a line with no heights", () => {
    expect(heightNow(line, null, said(640, 642, 641))).toBe(640);
    expect(heightNow(lineHeights({ source: 'route', coords: coords.map((c): Point3 => [c[0], c[1]]) }), 500, said(640, 642, 641))).toBe(640);
  });
  it("does not take a followed track's heights, which are a phone's, for the ground's", () => {
    expect(lineHeights({ source: 'track', coords })).toEqual([]);
    expect(lineHeights(null)).toEqual([]);
  });
  it('is not made up across a long stretch of line without heights', () => {
    const gap: Point3[] = [[18.4, -34, 500], [18.4, -33.99], [18.4, -33.98, 900]];
    expect(heightOnLine(lineHeights({ source: 'route', coords: gap }), 1100)).toBeNull();
  });
  it('is nothing with neither', () => {
    expect(heightNow([], null, [])).toBeNull();
  });
});

describe("the phone's height", () => {
  it('leaves out one wild reading', () => {
    expect(phoneHeight(said(640, 19_452, 642))).toBeNull();
    expect(phoneHeight(said(640, 2900, 642, 641))).toBe(640);
  });
  it('waits for readings that agree', () => {
    expect(phoneHeight(said(640, 641))).toBeNull();
    expect(phoneHeight(said(300, 640, 1100))).toBeNull();
  });
  it('leaves out rough fixes and readings from long before', () => {
    expect(phoneHeight(said(640, 641, 642).map((r) => ({ ...r, accuracy: 80 })))).toBeNull();
    expect(phoneHeight([...said(640, 641), { at: 3_600_000, accuracy: 8, heightM: 642 }])).toBeNull();
  });
  it('is said to 5 m, as it is no surer than that', () => {
    expect(phoneHeight(said(643, 644, 643))).toBe(645);
  });
  it('is counted from the sea, not from the ellipsoid Android gives it from', () => {
    expect(fromEllipsoid(670)).toBe(640);
  });
});
