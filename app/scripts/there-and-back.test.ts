import { describe, expect, it } from 'vitest';
import { isTwice, sortOf, waysOn, type Candidate, type Mapped } from './there-and-back';

// About 111 m of latitude a step.
const north = (n: number, east = 0) => [18 + east, -34 + n * 0.001];
const line = [north(0), north(1), north(2), north(3)];
const way = (highway: string, ...coords: number[][]): Mapped => ({ highway, name: null, coords });

describe('waysOn', () => {
  it('finds none where the line stops and nothing else is mapped', () => {
    expect(waysOn(line, 'last', [way('path', ...line)])).toEqual([]);
  });

  it('finds the path that carries on, and the road the line starts from', () => {
    const on = way('path', north(3), north(5));
    const road = way('residential', north(0, -0.003), north(0), north(0, 0.003));
    expect(waysOn(line, 'last', [way('path', ...line), on, road])).toEqual([on]);
    expect(waysOn(line, 'first', [way('path', ...line), on, road])).toEqual([road]);
  });

  it('counts one long way the line is only the first part of', () => {
    expect(waysOn(line, 'last', [way('path', ...line, north(6))])).toHaveLength(1);
  });

  it('does not count a way that only passes nearby', () => {
    expect(waysOn(line, 'last', [way('path', north(3, 0.002), north(6, 0.002))])).toEqual([]);
  });
});

const c = (over: Partial<Candidate>): Candidate => ({
  loop: false, pieces: null, shape: null, says: [], roundtrip: null, twice: false, first: ['residential'], last: [], lastName: 'High Falls', firstName: null, ...over
});

describe('sortOf', () => {
  it('is certain of a line from a road to a named dead end', () => {
    expect(sortOf(c({}))).toBe('dead end');
    // The line may be drawn from its far end.
    expect(sortOf(c({ first: [], last: ['path'], firstName: 'High Falls', lastName: null }))).toBe('dead end');
  });

  it('leaves to the owner a dead end with nothing named at it, which may only be where the mapping stops', () => {
    expect(sortOf(c({ lastName: null }))).toBe('ask');
    expect(sortOf(c({ first: [] }))).toBe('ask');
  });

  it('puts a line whose source speaks of coming back up for reading', () => {
    expect(sortOf(c({ last: ['path'], says: ['Return the same way.'] }))).toBe('source');
  });

  it('is never a loop, a line with gaps, a line said to be one way, or one that goes on', () => {
    expect(sortOf(c({ loop: true }))).toBe('no');
    expect(sortOf(c({ pieces: 'apart' }))).toBe('no');
    expect(sortOf(c({ shape: 'one-way' }))).toBe('no');
    expect(sortOf(c({ last: ['path'] }))).toBe('no');
    expect(sortOf(c({ roundtrip: 'yes' }))).toBe('no');
  });

  it("reads a relation whose own distance is twice the line, though it is tagged as a round trip", () => {
    expect(sortOf(c({ last: ['path'], roundtrip: 'yes', twice: true }))).toBe('source');
    expect(sortOf(c({ last: ['path'], twice: true }))).toBe('source');
  });
});

describe('isTwice', () => {
  it('compares the distance tag, in any of its spellings, with the line', () => {
    expect(isTwice('5km', 2522)).toBe(true);
    expect(isTwice('12.2 km', 6118)).toBe(true);
    expect(isTwice('6.1', 6118)).toBe(false);
    expect(isTwice(undefined, 6118)).toBe(false);
  });
});
