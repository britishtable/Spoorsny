import { describe, expect, it } from 'vitest';
import { hikeNote, kmOf, lengthOf, planNote, publishedKm } from './line-words';

describe('how a line drawn in pieces is said', () => {
  const by = { distanceM: 17000, by: 'CapeNature', url: 'x' };
  it('says what a length is of only where it is not the walk', () => {
    expect([kmOf(3507), kmOf(3507, 'apart'), kmOf(7590, 'joined')]).toEqual(['3.5 km', '3.5 km mapped', '7.6 km main line']);
    expect([publishedKm(by), publishedKm({ ...by, distanceM: 4600 })]).toEqual(['17 km', '4.6 km']);
  });
  it('says a length that is of the way there and back', () => {
    expect(kmOf(5400, lengthOf({ shape: 'out-and-back' }))).toBe('5.4 km there and back');
    expect(kmOf(5400, lengthOf({ shape: 'one-way' }))).toBe('5.4 km');
    expect(kmOf(5400, lengthOf({ pieces: 'joined' }))).toBe('5.4 km main line');
  });
  it('says what hiking mode follows', () => {
    expect(hikeNote({ distanceM: 1, ascentM: 1 })).toBeNull();
    expect(hikeNote({ distanceM: 1, ascentM: 1, pieces: 'apart' })).toMatch(/longest piece only/);
    expect(hikeNote({ distanceM: 1, ascentM: 1, pieces: 'joined' })).toMatch(/main line/);
  });
  it("says what the plan's figures are of", () => {
    expect(planNote({ distanceM: 1, ascentM: 1 })).toBeNull();
    expect(planNote({ distanceM: 1, ascentM: 1, pieces: 'apart' })).toMatch(/drawn in more than one piece.*longest piece only\.$/);
    expect(planNote({ distanceM: 1, ascentM: 1, pieces: 'joined', sideM: 5390 })).toMatch(/for the main line\. Another 5\.4 km of side paths/);
    expect(planNote({ distanceM: 1, ascentM: 1, pieces: 'apart' }, by)).toMatch(/longest piece only\. The whole walk is 17 km, from CapeNature\.$/);
  });
});
