import { describe, expect, it } from 'vitest';
import { cautiousFactor, cautiousS, roughness } from './walking-time';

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

describe('cautiousS', () => {
  it('counts the way down as well as the climb, slowed for the ground', () => {
    // On the flat 5 km is Naismith's hour; 600 m up another; 600 m down half of one.
    expect(cautiousS(5000, 0, 0, 1)).toBe(3600 * cautiousFactor(1));
    expect(cautiousS(5000, 600, 600, 1)).toBe(3600 * 2.5 * cautiousFactor(1));
  });
  it('is never quicker on rougher ground, and an unknown grade is not taken for an easy one', () => {
    const by = [0, 1, 2, 3, 4, 5].map(cautiousFactor);
    expect([...by].sort((a, b) => a - b)).toEqual(by);
    expect(cautiousFactor(null)).toBeGreaterThan(cautiousFactor(1));
  });
});
