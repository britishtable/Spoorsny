import { describe, expect, it } from 'vitest';
import { ESTIMATE_NOTE, estimatedTime } from './estimate';

describe('estimatedTime', () => {
  it("gives Naismith's time for the drawn line, marked as an estimate", () => {
    // 5 km and 600 m of climb: an hour for each.
    expect(estimatedTime(5000, 600)).toBe('≈ 2 h (estimate)');
    expect(estimatedTime(2400, 520)).toBe('≈ 1 h 21 (estimate)');
  });

  it('gives none without a climb to count: distance alone would understate a mountain', () => {
    expect(estimatedTime(5000, null)).toBeNull();
  });

  it('says how it is reckoned, and that no source gives a time', () => {
    expect(ESTIMATE_NOTE).toMatch(/Naismith/);
    expect(ESTIMATE_NOTE).toMatch(/no source gives a time/i);
  });
});
