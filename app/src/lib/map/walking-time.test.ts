import { describe, expect, it } from 'vitest';
import { cautiousS, roughness, SAFETY, typicalS, walkS } from './walking-time';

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

describe('typicalS', () => {
  it('is 17½ minutes a level kilometre, on a flat walk or a line with no heights, whatever the grade', () => {
    expect([0, 3, 5, null].map((g) => typicalS(ground(4000), g) / 60)).toEqual([70, 70, 70, 70]);
  });
  it('is about six hours for 8.3 km with 1,000 m up and down, on a path nothing grades', () => {
    const h = typicalS(ground(8300, 1000, 1000), null) / 3600;
    expect(h).toBeGreaterThan(5);
    expect(h).toBeLessThan(6.5);
  });
  it('is longer for a scramble than for the same climb on a path', () => {
    expect(typicalS(ground(2500, 757, 40), 4)).toBeGreaterThan(1.5 * typicalS(ground(2500, 757, 40), 1));
  });
  it('is a sixth less than what a hiker on the way is told to allow', () => {
    expect(walkS(ground(3000, 400, 100), 2)).toBeCloseTo(1.2 * typicalS(ground(3000, 400, 100), 2), 6);
  });
});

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
  it('is half as long again as the typical time', () => {
    expect(SAFETY).toBe(1.5);
    expect(cautiousS(g, 1)).toBeCloseTo(SAFETY * typicalS(g, 1), 6);
  });
  it('is longer for a hiker found to be slow, and no shorter for a quick one', () => {
    expect(cautiousS(g, 1, 2)).toBe(walkS(g, 1, 2));
    expect(cautiousS(g, 1, 0.6)).toBe(cautiousS(g, 1));
  });
  it('allows more where no grade is known than on an easy or middling path', () => {
    expect(cautiousS(g, null)).toBe(cautiousS(g, 3));
  });
  // Minutes allowed before the typical time was taken apart from the cautious one.
  it.each<[string, number, number, number, number | null, number]>([
    ['Platteklip Gorge, up and down', 4134, 697, 697, 1, 296.4],
    ['Skeleton Gorge, up and down', 4856, 554, 554, 1, 276.8],
    ["India Venster 'B', up and down", 4962, 797, 797, 4, 549.8],
    ['Mowbray Ridge', 8346, 1002, 1009, 3, 642.1],
    ['Noordhoek NW Ridge', 5518, 687, 387, 5, 531.1],
    ['Perdekop', 13187, 919, 932, 1, 595.0],
    ['Tafelberg Gully Route, up and down', 13956, 1067, 1067, null, 815.7],
    ['Blackburn Ravine - Noordhoek Peak Loop', 9495, 924, 751, null, 614.1],
    ['Wolfberg Cracks, up and down', 6248, 717, 717, null, 466.0],
    ['Platteklip Stream Trail', 4922, 128, 131, null, 183.5]
  ])('is no less than it was for %s', (_, distanceM, climbM, descentM, rough, was) => {
    const now = cautiousS(ground(distanceM, climbM, descentM), rough) / 60;
    expect(now).toBeGreaterThan(was - 0.1);
    expect(now).toBeLessThan(was * 1.01);
  });
});
