import { describe, expect, it } from 'vitest';
import { estimatedTime, estimateNote } from './estimate';

describe('estimatedTime', () => {
  it('gives a time for the drawn line, marked as an estimate, up to the next ten minutes', () => {
    // 105 minutes along and 600 m up on a plain path: 86 more.
    expect(estimatedTime({ distanceM: 5000, ascentM: 600, descentM: 0 }, 1)).toBe('≈ 3 h 20 (estimate)');
    expect(estimatedTime({ distanceM: 400, ascentM: 0, descentM: 0 }, 1)).toBe('≈ 10 min (estimate)');
  });

  it('is longer on rougher ground, and for a way down', () => {
    expect(estimatedTime({ distanceM: 5000, ascentM: 600, descentM: 0 }, 4)).toBe('≈ 4 h 40 (estimate)');
    expect(estimatedTime({ distanceM: 5000, ascentM: 600, descentM: 600 }, 1)).toBe('≈ 4 h (estimate)');
  });

  it('takes a way down it has no figure for as the climb again: too long, not too short', () => {
    expect(estimatedTime({ distanceM: 5000, ascentM: 600 }, 1)).toBe('≈ 4 h (estimate)');
  });

  it('gives none without a climb to count: distance alone would understate a mountain', () => {
    expect(estimatedTime({ distanceM: 5000, ascentM: null }, 1)).toBeNull();
  });

  it('gives none for a line too long for a day: past the 25 km Day hikes stops at, or past ten hours', () => {
    expect(estimatedTime({ distanceM: 60161, ascentM: 2028, descentM: 3077 }, 3)).toBeNull();
    expect(estimatedTime({ distanceM: 25001, ascentM: 0, descentM: 0 }, 1)).toBeNull();
    expect(estimatedTime({ distanceM: 25000, ascentM: 0, descentM: 0 }, 1)).toBe('≈ 8 h 50 (estimate)');
    expect(estimatedTime({ distanceM: 19700, ascentM: 1500, descentM: 1500 }, 3)).toBeNull();
  });

  it('says how it is reckoned, that no source gives a time, and when it is less sure', () => {
    expect(estimateNote(2)).toMatch(/20 minutes a km/);
    expect(estimateNote(2)).toMatch(/no source gives a time/i);
    expect(estimateNote(2)).not.toMatch(/how rough it is/);
    expect(estimateNote(null)).toMatch(/Nothing says how rough it is/);
  });
});
