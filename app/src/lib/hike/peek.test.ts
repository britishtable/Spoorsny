import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PEEK_RETURN_MS, peekReturn } from './peek';

describe('peekReturn', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('returns 30 s after it starts, with no touch', () => {
    const back = vi.fn();
    peekReturn(back);
    vi.advanceTimersByTime(PEEK_RETURN_MS - 1);
    expect(back).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('a touch starts the 30 s again', () => {
    const back = vi.fn();
    const p = peekReturn(back);
    vi.advanceTimersByTime(20_000);
    p.touch();
    vi.advanceTimersByTime(20_000);
    expect(back).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('an open card holds the return until it closes, then returns at once', () => {
    const back = vi.fn();
    const p = peekReturn(back);
    p.card(true);
    vi.advanceTimersByTime(PEEK_RETURN_MS * 3);
    expect(back).not.toHaveBeenCalled();
    p.card(false);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('a card closed before the time is up changes nothing', () => {
    const back = vi.fn();
    const p = peekReturn(back);
    p.card(true);
    vi.advanceTimersByTime(10_000);
    p.card(false);
    expect(back).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20_000);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('stopped, it never returns', () => {
    const back = vi.fn();
    const p = peekReturn(back);
    p.card(true);
    p.stop();
    vi.advanceTimersByTime(PEEK_RETURN_MS * 2);
    p.card(false);
    expect(back).not.toHaveBeenCalled();
  });
});
