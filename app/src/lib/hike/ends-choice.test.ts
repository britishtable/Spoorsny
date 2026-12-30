import { describe, expect, it } from 'vitest';
import { EndsChoice } from './ends-choice.svelte';

describe('EndsChoice', () => {
  it('follows the hike until the hiker moves the switch, and then says nothing of what they did not change', () => {
    let stored = false;
    const ends = new EndsChoice(() => stored);
    expect(ends.hidden).toBe(false);
    stored = true;
    expect(ends.hidden).toBe(true);
    expect(ends.patch).toEqual({});
  });

  it('turned off, says that it was chosen; turned on, only that', () => {
    let stored = true;
    const ends = new EndsChoice(() => stored);
    ends.hidden = false;
    expect(ends.patch).toEqual({ hideEnds: false, showEndsChosen: true });
    ends.reset();
    stored = false;
    ends.hidden = true;
    expect(ends.patch).toEqual({ hideEnds: true });
  });

  it('moved there and back is not moved: ends hidden meanwhile on another phone stay hidden', () => {
    let stored = false;
    const ends = new EndsChoice(() => stored);
    ends.hidden = true;
    ends.hidden = false;
    stored = true;
    expect(ends.hidden).toBe(true);
    expect(ends.patch).toEqual({});
  });
});
