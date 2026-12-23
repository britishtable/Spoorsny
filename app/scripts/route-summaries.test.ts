import { describe, it, expect } from 'vitest';
import {
  compose, crossings, endName, junctionsMet, mainLine, passed, profileOf, shapeOf, summarise, taggedLengths, type Way
} from './route-summaries';
import type { Point3 } from '../src/lib/map/profile';

// At this latitude 0.001 degrees north is 111 m, and east is about 93 m.
const LAT = -33;
const north = (n: number, z = 100, lon = 19): Point3 => [lon, LAT + n * 0.001, z];
const line = (heights: number[]): Point3[] => heights.map((z, i) => north(i, z));
const east = (metres: number) => 19 + metres / 93_300;

describe('mainLine', () => {
  it('takes the first main segment, else the longest line, and counts the unsegmented pieces', () => {
    const f = (props: object, n: number) => ({ properties: { routeId: 'a', ...props }, geometry: { coordinates: line(Array(n).fill(1)) } });
    expect(mainLine([f({}, 9), f({ role: 'main' }, 3), f({ role: 'main' }, 5)])!.coords).toHaveLength(3);
    expect(mainLine([f({ role: 'approach' }, 3), f({}, 5)])!.coords).toHaveLength(5);
    expect(mainLine([f({ role: 'main' }, 11), f({}, 6)])!.pieces).toBe(true);
    expect(mainLine([f({ role: 'main' }, 101), f({}, 2)])!.pieces).toBe(false);
  });
});

describe('shapeOf', () => {
  it('calls a line that ends within 150 m of its start a loop', () => {
    const square: Point3[] = [north(0), north(5), north(5, 100, east(500)), north(0, 100, east(500)), north(1)];
    expect(shapeOf(square)).toBe('loop');
  });
  it('tells a line that retraces itself from a loop, and leaves an open one open', () => {
    expect(shapeOf([north(0), north(5), north(10), north(5), north(0)])).toBe('retrace');
    expect(shapeOf([north(0), north(10)])).toBe('open');
  });
});

describe('endName', () => {
  const at = (name: string, metres: number) => ({ name, kind: 'hut', lon: east(metres), lat: LAT });
  it('takes a trailhead first, then a landmark, then a map name, only within 300 m', () => {
    expect(endName(north(0), [[at('Gate', 250)], [at('Hut', 10)], []])).toBe('Gate');
    expect(endName(north(0), [[at('Far', 400)], [at('Hut', 90), at('Near hut', 20)], []])).toBe('Near hut');
    expect(endName(north(0), [[], [], [at('Far', 400)]])).toBeNull();
  });
});

describe('profileOf', () => {
  it('says which half the climbing is in and where the high point falls', () => {
    expect(profileOf(line([100, 300, 500, 500, 500]))).toMatchObject({ climbing: 'first', highM: 500, at: expect.closeTo(0.5) });
    expect(profileOf(line([100, 100, 100, 300, 500]))).toMatchObject({ climbing: 'second', at: 1 });
    expect(profileOf(line([100, 200, 300, 400, 500]))).toMatchObject({ climbing: 'steady' });
    expect(profileOf(line([100, 110, 100, 120, 100]))).toMatchObject({ climbing: 'little' });
    expect(profileOf([[19, LAT], [19, LAT + 0.01]])).toBeNull();
  });
});

describe('passed', () => {
  const l = line(Array(20).fill(100));
  const p = (name: string, kind: string, n: number, off: number) => ({ name, kind, lon: east(off), lat: LAT + n * 0.001 });
  it('lists places in walking order: peaks within 50 m as gone over, others within 150 m as passed', () => {
    expect(passed(l, [p('Falls', 'waterfall', 10, 100), p('Top', 'peak', 5, 30), p('Other top', 'peak', 6, 100), p('Far cave', 'cave', 2, 200)]))
      .toEqual([{ name: 'Top', over: true }, { name: 'Falls', over: false }]);
  });
  it('keeps at most five, peaks before lesser places, and each name once', () => {
    const many = [1, 2, 3, 4, 5].map((i) => p(`View ${i}`, 'viewpoint', i, 0));
    const out = passed(l, [...many, p('Top', 'peak', 9, 0), p('Top', 'peak', 9, 10)]);
    expect(out.map((x) => x.name)).toEqual(['View 1', 'View 2', 'View 3', 'View 4', 'Top']);
  });
  it('leaves out names already said', () => {
    expect(passed(l, [p('Gate hut', 'hut', 0, 0)], ['Gate hut'])).toEqual([]);
  });
});

describe('crossings', () => {
  const across = (name: string | undefined, n: number, extra = {}) =>
    ({ tags: { ...(name && { name }), ...extra }, coords: [[east(-200), LAT + n * 0.001], [east(200), LAT + n * 0.001]] });
  it('names what the line crosses in walking order, marking intermittent, each once', () => {
    const l = line(Array(20).fill(100));
    expect(crossings(l, [across('B Stream', 8.5, { intermittent: 'yes' }), across('A River', 2.5), across('A River', 12.5), across(undefined, 4.5), across('Miss', 30)]))
      .toEqual([{ name: 'A River', intermittent: false }, { name: 'B Stream', intermittent: true }]);
  });
});

describe('junctionsMet', () => {
  it('names the routes whose lines come within 15 m, in walking order, not itself', () => {
    const l = line(Array(20).fill(100));
    const other = (title: string, n: number, off = 0) => ({ title, lines: [[[east(off), LAT + n * 0.001], [east(500), LAT + n * 0.001]]] });
    expect(junctionsMet(l, 'Me', [other('Late', 15), other('Early', 2), other('Me', 3), other('Off', 5, 100)])).toEqual(['Early', 'Late']);
  });
});

describe('taggedLengths', () => {
  it('measures, by length, the tags of the way nearest each sampled point', () => {
    const l = line(Array(11).fill(100)); // about 1.1 km
    const ways: Way[] = [
      { tags: { highway: 'path' }, coords: [north(0), north(4)] },
      { tags: { highway: 'track', sac_scale: 'hiking' }, coords: [north(4), north(10)] },
      { tags: { highway: 'residential' }, coords: [[east(100), LAT], [east(100), LAT + 0.01]] }
    ];
    const t = taggedLengths(l, ways, ['highway', 'sac_scale']);
    expect(t.total).toBeCloseTo(1113, -2);
    expect(t.values.highway.path).toBeCloseTo(445, -2);
    expect(t.values.highway.track).toBeCloseTo(668, -2);
    expect(t.values.highway.residential).toBeUndefined();
    expect(t.values.sac_scale.hiking).toBeCloseTo(668, -2);
  });
});

const tags = (total: number, values: Record<string, Record<string, number>>) => ({ total, values });

describe('compose', () => {
  const base = { shape: 'loop' as const, start: null, end: null, pieces: false, profile: null, places: [], crossed: [], water: [], routes: [], paths: tags(1000, {}), surface: null };
  it('writes at most four sentences from the facts, without the total distance or climb', () => {
    const text = compose({
      ...base, shape: 'open', start: 'A Hut', end: 'B Falls',
      profile: { climbing: 'first', highM: 1542, at: 0.34 },
      places: [{ name: 'Top', over: true }, { name: 'Cave', over: false }],
      crossed: [{ name: 'Disa River', intermittent: false }, { name: 'Dry Spruit', intermittent: true }],
      water: ['Spring'], routes: ['One', 'Two', 'Three', 'Four', 'Five'],
      paths: tags(10000, { highway: { path: 6000, footway: 1000, track: 2000 }, sac_scale: { mountain_hiking: 3000, demanding_mountain_hiking: 1200 }, trail_visibility: { bad: 600 } }),
      surface: tags(10000, { surface: { ground: 3000, rock: 800 } })
    });
    expect(text).toBe(
      'The line runs from A Hut to B Falls, going over Top and passing near Cave. ' +
      'Going that way, most of the climbing is in the first half, and the high point, about 1540 m, is about a third of the way along. ' +
      'It crosses the Disa River and Dry Spruit (mapped as intermittent); it passes near a water point, Spring; it meets One, Two, Three and Four, among others. ' +
      'OSM maps 7.0 km of it as path and 2.0 km as track; it grades 3.0 km as mountain hiking (SAC T2) and 1.2 km as demanding mountain hiking (SAC T3); it marks the path as hard to see for 600 m; it records the surface as ground for 3.0 km and rock for 800 m.'
    );
  });
  it('says nothing of a tag on less than a quarter of the line, save steep grades and bad visibility over 300 m', () => {
    const paths = tags(10000, { highway: { path: 2000 }, sac_scale: { mountain_hiking: 1000, alpine_hiking: 400 }, trail_visibility: { bad: 200, good: 2000 } });
    expect(compose({ ...base, paths, surface: tags(10000, { surface: { ground: 2000 } }) }))
      .toBe('A loop. OSM grades 400 m of it as alpine hiking (SAC T4).');
  });
  it('calls an open line with no named end a one-way line', () => {
    expect(compose({ ...base, shape: 'open' })).toBe('A one-way line.');
    expect(compose({ ...base, shape: 'open', pieces: true })).toBe('The longest unbroken piece of the mapped line is one way.');
  });
  it('says when the line read is only the longest piece', () => {
    expect(compose({ ...base, pieces: true, start: 'X' })).toBe('The longest unbroken piece of the mapped line is a loop from X.');
  });
});

describe('summarise', () => {
  it('puts a route together from its lines and the region data', () => {
    const coords = line([100, 200, 300, 400, 500, 500, 500, 500, 500, 500, 500]);
    const text = summarise({
      title: 'Me', lines: [{ properties: { routeId: 'me', role: 'main' }, geometry: { coordinates: coords } }],
      trailheads: [], landmarks: [{ name: 'Start Hut', kind: 'hut', lon: 19, lat: LAT }],
      names: [{ name: 'Top', kind: 'peak', lon: 19, lat: LAT + 0.005 }],
      waterways: [], others: [], paths: [], surface: null
    });
    expect(text).toContain('near Start Hut');
    expect(text).toContain('going over Top');
    expect(text).toContain('first half');
  });
});
