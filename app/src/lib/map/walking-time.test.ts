import { describe, expect, it } from 'vitest';
import { cautiousS, roughness, walkS } from './walking-time';

describe('roughness', () => {
  it.each([
    ['3 ***', null, 3],
    ['0*: If kept to the jeep track', null, 0],
    ['1/2 ***', null, 2],
    ['5 (or 3) ****', null, 5],
    ['3 ***', 'Hiking (SAC T1)', 3],
    [null, 'Hiking (SAC T1)', 1],
    [null, 'Mountain hiking (SAC T2)', 1],
    [null, 'Demanding mountain hiking (SAC T3)', 2],
    [null, 'Difficult alpine hiking (SAC T6)', 5],
    ['Moderate', null, null],
    [null, null, null]
  ])('of grade %s and difficulty %s is %s', (grade, difficulty, want) => {
    expect(roughness({ grade, difficulty })).toBe(want);
  });
  it('is unknown for a route that says nothing', () => {
    expect(roughness({})).toBeNull();
  });
});

const ground = (distanceM: number, climbM = 0, descentM = 0) => ({ distanceM, climbM, descentM });
const min = (s: number) => Math.round(s / 60);

describe('walkS', () => {
  it('is 21 minutes a level kilometre, whatever the grade', () => {
    expect([0, 3, 5, null].map((g) => min(walkS(ground(3000), g)))).toEqual([63, 63, 63, 63]);
  });
  it('adds for the climb, and half as much for the same way down', () => {
    expect(min(walkS(ground(0, 1000), 0))).toBe(115);
    expect(min(walkS(ground(0, 0, 1000), 0))).toBe(58);
  });
  it('climbs a quarter slower with each grade, and takes an ungraded route as grade 2', () => {
    const up = [0, 1, 2, 3, 4, 5].map((g) => walkS(ground(0, 500), g));
    for (let g = 1; g < up.length; g++) expect(up[g] / up[g - 1]).toBeCloseTo(1.25, 10);
    expect(walkS(ground(0, 500), null)).toBe(up[2]);
  });
  it("takes one hiker's pace", () => {
    expect(walkS(ground(4000, 300, 100), 1, 1.5)).toBeCloseTo(1.5 * walkS(ground(4000, 300, 100), 1), 6);
  });
  it("comes to the guide's own time for Platteklip Gorge, 1 to 3 hours up and up to 1½ down", () => {
    expect(walkS(ground(2067, 697), 1) / 3600).toBeLessThan(3);
    expect(walkS(ground(2067, 697), 1) / 3600).toBeGreaterThan(2);
    expect(walkS(ground(2067, 0, 697), 1) / 3600).toBeGreaterThanOrEqual(1.4);
  });
});

describe('cautiousS', () => {
  const g = ground(3000, 400, 100);
  it('is a quarter longer than the estimate', () => {
    expect(cautiousS(g, 1)).toBeCloseTo(1.25 * walkS(g, 1), 6);
  });
  it('is longer for a hiker found to be slow, and no shorter for a quick one', () => {
    expect(cautiousS(g, 1, 2)).toBe(walkS(g, 1, 2));
    expect(cautiousS(g, 1, 0.6)).toBe(cautiousS(g, 1));
  });
  it('allows more where no grade is known than on an easy or middling path', () => {
    expect(cautiousS(g, null)).toBe(cautiousS(g, 3));
  });
});
