import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIET_MS, RESET_MS, tapAgain } from './tap-again.svelte';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a button that asks for a second tap', () => {
  it('does not take a double tap for one', () => {
    const again = tapAgain();
    expect(again.tap()).toBe(false);
    expect([again.asking, again.quiet]).toEqual([true, true]);
    vi.advanceTimersByTime(QUIET_MS - 1);
    expect(again.tap()).toBe(false);
    expect(again.asking).toBe(true);
    vi.advanceTimersByTime(1);
    expect(again.quiet).toBe(false);
    expect(again.tap()).toBe(true);
    expect(again.asking).toBe(false);
  });
  it('stops asking after a while, however often it was tapped too soon', () => {
    const again = tapAgain();
    again.tap();
    again.tap();
    vi.advanceTimersByTime(RESET_MS);
    expect(again.asking).toBe(false);
    expect(again.tap()).toBe(false);
  });
  it('put back, starts over, and an old wait does not end the new one', () => {
    const again = tapAgain();
    again.tap();
    vi.advanceTimersByTime(RESET_MS - 100);
    again.reset();
    again.tap();
    vi.advanceTimersByTime(200);
    expect(again.asking).toBe(true);
  });
});
