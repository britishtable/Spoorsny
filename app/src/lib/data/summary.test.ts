import { describe, expect, it } from 'vitest';
import { noWriteUp, routeSummary } from './summary';

describe('routeSummary: the few lines the overview beside the map gives of a route', () => {
  it('is what the route is, before how to get there or the step-by-step', () => {
    expect(routeSummary({ Location: 'Park at the top of Theresa Avenue.', Overview: 'The most popular path up the Apostles.', 'Route Description': 'A long diagonal path.' }))
      .toBe('The most popular path up the Apostles.');
  });
  it('is the description when there is no overview', () => {
    expect(routeSummary({ Location: 'Park at the nek.', 'Route Description': 'Up the gully to the saddle.' })).toBe('Up the gully to the saddle.');
  });
  it('is the first thing written that is not where to park', () => {
    expect(routeSummary({ Location: 'Park at the nek.', '': 'A fine scramble.' })).toBe('A fine scramble.');
    expect(routeSummary({ '': 'A fine scramble.', Notes: 'Loose rock.' })).toBe('A fine scramble.');
  });
  it('is where it starts when that is all there is, and nothing when nothing is written', () => {
    expect(routeSummary({ Location: 'Park at the nek.' })).toBe('Park at the nek.');
    expect(routeSummary({})).toBeNull();
    expect(routeSummary({ Overview: '   ' })).toBeNull();
  });
  it('reads headings whatever their case', () => {
    expect(routeSummary({ LOCATION: 'Park.', overview: 'The classic.' })).toBe('The classic.');
  });
});

describe('noWriteUp', () => {
  it("is true only for a guide route whose page has no text, so its page says so rather than look broken", () => {
    expect(noWriteUp({ source: 'mountain-meanders', sections: {} })).toBe(true);
    expect(noWriteUp({ source: 'mountain-meanders', sections: { Overview: 'A walk.' } })).toBe(false);
    expect(noWriteUp({ source: 'openstreetmap', sections: {} })).toBe(false);
  });
});
