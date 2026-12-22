import { describe, expect, it } from 'vitest';
import { matches, moreLabel, normalise, search, type SearchSources } from './search';

const regions = [{ id: 'cape-town', label: 'Cape Town' }, { id: 'hex-river', label: 'Hex River' }];
const sources = (over: Partial<SearchSources>): SearchSources => ({ routes: [], areas: [], places: [], regions, ...over });
const route = (title: string, regionId = 'cape-town', aliases?: string[]) => ({ id: title, title, aliases, regionId, detail: 'Somewhere · grade 2' });
const names = (query: string, s: SearchSources, kind: string) =>
  search(query, s, 'cape-town').find((g) => g.kind === kind)?.results.map((r) => r.name) ?? [];

describe('normalise', () => {
  it('drops case, accents and apostrophes, and turns hyphens to spaces', () => {
    expect(normalise("Lion's Head  South-East Arête")).toBe('lions head south east arete');
    expect(normalise('  Lion’s   Head ')).toBe('lions head');
  });
});

describe('matches', () => {
  it.each([
    ['lions head', "Lion's Head Summit"],
    ['head lion', "Lion's Head"],
    ['kast', 'Kasteelspoort path (KP)'],
    ['arete', 'South East Arête'],
    ["lion's", 'Lions Head 360 route'],
    ['kloof-corner', 'Kloof Corner']
  ])('%s finds %s', (q, name) => expect(matches(q, name)).toBe(true));
  it.each([
    ['poort', 'Kasteelspoort'],
    ['', 'Anything'],
    ['   ', 'Anything'],
    ["'", 'Anything'],
    ['lion peak', "Lion's Head"]
  ])('%j does not find %s', (q, name) => expect(matches(q, name)).toBe(false));
});

describe('search', () => {
  it('finds a merged route by its other name, and shows it under its title', () => {
    const s = sources({ routes: [route('Lions Head 360 route', 'cape-town', ["Lion's Head Summit"])] });
    expect(names('summit', s, 'route')).toEqual(['Lions Head 360 route']);
  });

  it('finds places by what they are, and says what they are', () => {
    const place = (name: string) => ({ name, kind: 'hut', kindLabel: 'Hut', lon: 19, lat: -33, regionId: 'cape-town' });
    const got = search('hut', sources({ places: [place('Thomas Hut'), place('Pells')] }), 'cape-town');
    expect(got).toHaveLength(1);
    expect(got[0].results.map((r) => r.name).sort()).toEqual(['Pells', 'Thomas Hut']);
    expect(got[0].results[0].detail).toBe('hut');
  });

  it('says how high a peak is', () => {
    const s = sources({ places: [{ name: 'Tierkop', kind: 'peak', kindLabel: 'Peak', lon: 19.3, lat: -33.5, regionId: 'cape-town', ele: 1500 }] });
    expect(search('tierkop', s, 'cape-town')[0].results[0]).toMatchObject({ kind: 'place', detail: 'peak · 1,500 m', ele: 1500 });
  });

  it('finds a place by its name and what it is together', () => {
    const s = sources({ places: [{ name: 'Kasteelspoort', kind: 'cave', kindLabel: 'Cave', lon: 18, lat: -33, regionId: 'cape-town' }, { name: 'Kasteelspoort', kind: 'hut', kindLabel: 'Hut', lon: 18.1, lat: -33, regionId: 'cape-town' }] });
    const got = search('kasteelspoort cave', s, 'cape-town');
    expect(got).toHaveLength(1);
    expect(got[0].results).toHaveLength(1);
    expect(got[0].results[0]).toMatchObject({ kind: 'place', placeKind: 'cave' });
  });

  it('puts names that start with the text first, then the open region, then the alphabet', () => {
    const s = sources({ routes: [route('Kasteels Buttress', 'hex-river'), route('Old Kasteelspoort'), route('Kasteelspoort'), route('Kasteel Zebra', 'hex-river'), route('Kasteel Aardvark', 'hex-river')] });
    expect(names('kast', s, 'route')).toEqual(['Kasteelspoort', 'Kasteel Aardvark', 'Kasteel Zebra', 'Kasteels Buttress', 'Old Kasteelspoort']);
  });

  it('gives the groups in order, and leaves out the empty ones', () => {
    const s = sources({ areas: [{ id: 'a', name: 'Hex Valley', regionId: 'hex-river', detail: '3 routes' }] });
    expect(search('hex', s, 'cape-town').map((g) => g.kind)).toEqual(['area', 'region']);
    expect(search('zzzz', s, 'cape-town')).toEqual([]);
    expect(search('  ', s, 'cape-town')).toEqual([]);
  });

  it('says so when a result is in another region, and only then', () => {
    const s = sources({ routes: [route('Far Ridge', 'hex-river'), route('Near Ridge')] });
    const got = search('ridge', s, 'cape-town')[0].results;
    expect(got.find((r) => r.name === 'Far Ridge')!.detail).toBe('Somewhere · grade 2 · Hex River');
    expect(got.find((r) => r.name === 'Near Ridge')!.detail).toBe('Somewhere · grade 2');
  });

  it('carries what a pick needs: the id, the region and, for a place, where it is', () => {
    const s = sources({ places: [{ name: 'Thomas Hut', kind: 'hut', kindLabel: 'Hut', lon: 19.4, lat: -33.5, regionId: 'hex-river' }] });
    expect(search('thomas', s, 'cape-town')[0].results[0]).toEqual({
      kind: 'place', name: 'Thomas Hut', regionId: 'hex-river', detail: 'hut · Hex River', lon: 19.4, lat: -33.5, placeKind: 'hut'
    });
    expect(search('hex', s, 'cape-town').find((g) => g.kind === 'region')!.results[0]).toMatchObject({ kind: 'region', id: 'hex-river', name: 'Hex River' });
  });
});

describe('moreLabel', () => {
  it('counts the rest of a group in the singular or the plural', () => {
    expect(moreLabel(1, 'route')).toBe('+ 1 more route');
    expect(moreLabel(2, 'route')).toBe('+ 2 more routes');
    expect(moreLabel(1, 'place')).toBe('+ 1 more place');
    expect(moreLabel(3, 'area')).toBe('+ 3 more areas');
  });
});
