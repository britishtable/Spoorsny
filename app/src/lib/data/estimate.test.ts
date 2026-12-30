import { describe, expect, it } from 'vitest';
import { estimatedTime, estimateNote } from './estimate';

describe('estimatedTime', () => {
  it('gives 8.3 km with 1,000 m up and down as the range most guides would, not one long figure', () => {
    expect(estimatedTime({ distanceM: 8300, ascentM: 1000, descentM: 1000 }, null)).toBe('About 5½–8 h (estimate)');
  });

  it('gives a short or flat walk in minutes, and a longer one to the half hour', () => {
    expect(estimatedTime({ distanceM: 400, ascentM: 0, descentM: 0 }, 1)).toBe('About 5–10 min (estimate)');
    expect(estimatedTime({ distanceM: 3000, ascentM: 0, descentM: 0 }, null)).toBe('About 50–70 min (estimate)');
    expect(estimatedTime({ distanceM: 5000, ascentM: 0, descentM: 0 }, null)).toBe('About 1½–2 h (estimate)');
    expect(estimatedTime({ distanceM: 50, ascentM: 0, descentM: 0 }, 1)).toBe('About 5 min (estimate)');
  });

  it('is longer on rougher ground, and for a way down', () => {
    expect(estimatedTime({ distanceM: 5000, ascentM: 600, descentM: 0 }, 1)).toBe('About 2½–3½ h (estimate)');
    expect(estimatedTime({ distanceM: 5000, ascentM: 600, descentM: 0 }, 4)).toBe('About 3½–5 h (estimate)');
    expect(estimatedTime({ distanceM: 5000, ascentM: 600, descentM: 600 }, 1)).toBe('About 3–4 h (estimate)');
  });

  it('takes a way down it has no figure for as the climb again: too long, not too short', () => {
    expect(estimatedTime({ distanceM: 5000, ascentM: 600 }, 1)).toBe('About 3–4 h (estimate)');
  });

  it('gives none without a climb to count: distance alone would understate a mountain', () => {
    expect(estimatedTime({ distanceM: 5000, ascentM: null }, 1)).toBeNull();
  });

  it('gives none for a line too long for a day: past the 25 km Day hikes stops at, or past ten hours', () => {
    expect(estimatedTime({ distanceM: 60161, ascentM: 2028, descentM: 3077 }, 3)).toBeNull();
    expect(estimatedTime({ distanceM: 25001, ascentM: 0, descentM: 0 }, 1)).toBeNull();
    expect(estimatedTime({ distanceM: 25000, ascentM: 0, descentM: 0 }, 1)).toBe('About 6½–9½ h (estimate)');
    expect(estimatedTime({ distanceM: 19700, ascentM: 1500, descentM: 1500 }, 3)).toBeNull();
  });

  it('says how it is reckoned, that no source gives a time, and when it is less sure', () => {
    expect(estimateNote(2)).toMatch(/from the times guides give for other South African walks/);
    expect(estimateNote(2)).toMatch(/no source gives a time/i);
    expect(estimateNote(2)).not.toMatch(/how rough it is/);
    expect(estimateNote(null)).toMatch(/Nothing says how rough it is/);
  });
});
