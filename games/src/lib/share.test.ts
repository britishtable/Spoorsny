import { describe, it, expect } from 'vitest';
import { challengeText, weeklyShareText, ADDRESS } from './share';
import { unpackPins } from './challenge';
import data from '../content/holes.json';
import type { Content } from '../content/types';

const content = data as unknown as Content;

describe('what is shared', () => {
  it('a challenge names the hole and the time, and its address carries the pins back', () => {
    const hole = content.holes[0];
    const text = challengeText(hole, hole.ref.pins, hole.ref.min);
    expect(text).toContain(hole.title);
    const at = text.split('\n').at(-1)!;
    expect(at.startsWith(`${ADDRESS}#/challenge/${hole.id}/`)).toBe(true);
    expect(unpackPins(hole, at.split('/').at(-1)!)).toEqual(hole.ref.pins);
  });
  it('a weekly course gives a square a hole and counts only the holes played', () => {
    const holes = content.holes.slice(0, 3);
    const text = weeklyShareText(4, holes, { [holes[0].id]: { min: holes[0].ref.min, grade: 'birdie' }, [holes[2].id]: { min: holes[2].par + 9, grade: 'bogey' } });
    const [head, sum, squares, at] = text.split('\n');
    expect(head).toContain('weekly course 4');
    expect(sum).toContain('4 of 9 stars');
    expect(squares).toBe('🟩⬛🟧');
    expect(at).toBe(`${ADDRESS}#/weekly`);
  });
});
