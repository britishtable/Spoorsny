import { describe, it, expect } from 'vitest';
import { get } from 'svelte/store';
import { purposeState, resetPurposeState, setPurposeState } from './purpose-state';

describe('purposeState', () => {
  it('is Everything again once reset, so a purpose never waits for the next home page', () => {
    setPurposeState({ id: 'scrambles', grades: { lo: 3, hi: 4 } });
    expect(get(purposeState).id).toBe('scrambles');
    resetPurposeState();
    expect(get(purposeState)).toEqual({ id: null, grades: { lo: 1, hi: 5 } });
  });

  it("takes a change in Explore's hidden kinds, and keeps the same state for the same kinds", () => {
    setPurposeState({ id: 'explore', grades: { lo: 1, hi: 5 }, hidden: ['cave'] });
    const first = get(purposeState);
    setPurposeState({ id: 'explore', grades: { lo: 1, hi: 5 }, hidden: ['cave'] });
    expect(get(purposeState)).toBe(first);
    setPurposeState({ id: 'explore', grades: { lo: 1, hi: 5 }, hidden: ['cave', 'peak'] });
    expect(get(purposeState).hidden).toEqual(['cave', 'peak']);
    setPurposeState({ id: 'explore', grades: { lo: 1, hi: 5 }, hidden: [] });
    expect(get(purposeState).hidden).toEqual([]);
    resetPurposeState();
  });

  it("takes a change in Day hikes' lengths, and keeps the same state for the same lengths", () => {
    const grades = { lo: 1, hi: 5 };
    setPurposeState({ id: 'day-hikes', grades, lengths: { lo: 1, hi: 4 } });
    const first = get(purposeState);
    setPurposeState({ id: 'day-hikes', grades, lengths: { lo: 1, hi: 4 } });
    expect(get(purposeState)).toBe(first);
    setPurposeState({ id: 'day-hikes', grades, lengths: { lo: 3, hi: 3 } });
    expect(get(purposeState).lengths).toEqual({ lo: 3, hi: 3 });
    setPurposeState({ id: 'day-hikes', grades });
    expect(get(purposeState).lengths).toBeUndefined();
    resetPurposeState();
  });
});
