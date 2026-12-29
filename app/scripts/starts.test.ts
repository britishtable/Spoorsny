import { describe, expect, it } from 'vitest';
import type { RouteContent } from '../src/lib/data/types';
import { withStarts } from './starts';

const route = (over: Partial<RouteContent>) => ({ id: 'a', title: 'A', source: 'openstreetmap', segments: [], ...over }) as RouteContent;
const leg = (from: string | null) => ({ from, to: null, note: null, approximate: false });
const startOf = (over: Partial<RouteContent>, written: Record<string, string> = {}, summaries = new Map<string, string>()) => {
  const r = route(over);
  withStarts([r], written, new Map([['tokai', 'Upper Tokai parking'], ['gate', 'Gate 1']]), summaries);
  return r.start;
};
const note = (text: string) => ({ notes: [{ text, sources: [] }], legs: [] }) as unknown as RouteContent['trail'];

describe('withStarts', () => {
  it('names the trailheads a route starts from', () => {
    expect(startOf({ trailheads: ['tokai'] })).toBe('at Upper Tokai parking');
    expect(startOf({ trailheads: ['tokai', 'gate'] })).toBe('at Upper Tokai parking or Gate 1');
  });

  it('names where the first approach comes from, which is the one the distance counts', () => {
    const segments = ['From Theresa Avenue', 'From Kloof Nek'].map((name, i) => ({ segmentId: `s${i}`, role: 'approach' as const, name, note: null }));
    expect(startOf({ segments })).toBe('at Theresa Avenue');
    expect(startOf({ segments: [{ ...segments[0], name: null }] })).toBeUndefined();
  });

  it("names a multi-day hike's first day's start, and one of our own routes' first leg's", () => {
    expect(startOf({ multiDay: { dayList: [{ from: 'Harkerville Hut' }] } as unknown as RouteContent['multiDay'] })).toBe('at Harkerville Hut');
    expect(startOf({ source: 'kaapspoor', trail: { legs: [leg('Pells Hut')], notes: [] } as unknown as RouteContent['trail'] })).toBe('at Pells Hut');
    expect(startOf({ source: 'kaapspoor', trail: { legs: [leg(null)], notes: [] } as unknown as RouteContent['trail'] })).toBeUndefined();
  });

  it('writes a start that is a thing, not a name, as a sentence would', () => {
    for (const [from, said] of [['Parking area at the reserve office', 'at the parking area at the reserve office'], ['Bridge on the P345', 'at the bridge on the P345'], ['Main entrance', 'at the main entrance'], ['Trailhead on the Sani Pass road', 'at the trailhead on the Sani Pass road']])
      expect(startOf({ multiDay: { dayList: [{ from }] } as unknown as RouteContent['multiDay'] })).toBe(said);
  });

  it('says nothing for a start that names no place', () => {
    for (const from of ['Trail start', 'Past Madonna and Child Falls', 'Start'])
      expect(startOf({ multiDay: { dayList: [{ from }] } as unknown as RouteContent['multiDay'] })).toBeUndefined();
  });

  it("gives the words written for a route, which must be in its own note or its map summary", () => {
    expect(startOf({ trail: note('It starts at Kamberg camp and climbs.') }, { a: 'at Kamberg camp' })).toBe('at Kamberg camp');
    expect(startOf({}, { a: 'near De Hoek Hut' }, new Map([['a', 'The line runs from De Hoek Hut to B.']]))).toBe('near De Hoek Hut');
    expect(() => startOf({ trail: note('It starts at Kamberg camp.') }, { a: 'at the hotel' })).toThrow(/a: .*the hotel/);
    expect(() => startOf({ trail: note('It starts at Kamberg camp.') }, { a: 'Kamberg camp' })).toThrow(/Kamberg camp/);
    expect(() => startOf({}, { b: 'at Kamberg camp' })).toThrow(/b/);
  });

  it('says nothing for a route whose data names no start', () => {
    expect(startOf({ sections: { Location: 'Park at the top of the road.' } })).toBeUndefined();
  });
});
