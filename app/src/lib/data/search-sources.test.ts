import { REGIONS } from '$lib/map/region';
import { describe, expect, it } from 'vitest';
import { loadPlaces, routeAndAreaSources } from './search-sources';
import { search } from './search';
import { placeCard, type PlaceEntry } from '$lib/map/places';
import type { RouteIndexEntry } from './types';
import type { AreaDef } from './area-map';

const entry = (id: string, title: string, area: string[], coords: { lat: number; lon: number } | null, grade: string | null = '3 ***'): RouteIndexEntry => ({
  id, title, area, coords: coords ? { ...coords, zoom: 15 } : null, coordsSource: coords ? 'crawl' : null, coordsAccuracyM: null, coordsOsm: null,
  mentionedPaths: [], hasLine: false, grade, gradeSource: grade ? 'label' : null, graded: !!grade, time: null, heightGain: null,
  isFullEntry: true, source: 'mountain-meanders', difficulty: null
});
const area = (id: string, name: string, parent: string | null): AreaDef => ({ id, name, short: name, parent, color: '#000', overview: '', popular: [] });

const entries = [
  entry('tm-aw-a', 'Blind Gully', ['Table-Mountain', 'atlantic-west'], { lat: -33.97, lon: 18.39 }),
  entry('tm-aw-b', 'Nowhere Gully', ['Table-Mountain', 'atlantic-west'], null, null),
  { ...entry('hex-1', 'Pells Hut – Waaihoek Peak', ['hex-river'], { lat: -33.4, lon: 19.6 }, null), aliases: ['Waaihoek'] },
  entry('cc-1', 'Anysberg', ['cape-country', 'cape-karoo'], { lat: -33.47, lon: 20.7 })
];
const areas = [area('table-mountain', 'Table Mountain', null), area('table-mountain--atlantic-west', 'Atlantic (West)', 'table-mountain'), area('peninsula--empty', 'Empty', null)];

describe('routeAndAreaSources', () => {
  const got = routeAndAreaSources(entries, areas);
  const route = (id: string) => got.routes.find((r) => r.id === id);

  it('places a route in the region its ground is in', () => {
    expect(route('tm-aw-a')!.regionId).toBe('cape-town');
    expect(route('hex-1')!.regionId).toBe('hex-river');
  });
  it("places an unlocated route with its area's region", () => expect(route('tm-aw-b')!.regionId).toBe('cape-town'));
  it('leaves out a route no region covers', () => expect(route('cc-1')).toBeUndefined());
  it('says where a route is and how hard, leaving out what is not known', () => {
    expect(route('tm-aw-a')!.detail).toBe('Atlantic (West) · grade 3');
    expect(route('tm-aw-b')!.detail).toBe('Atlantic (West)');
    expect(route('hex-1')!.detail).toBe('');
  });
  it("says a hike's closure notice in its search result", () => {
    const closure = { text: 'Closed.', date: '2026-05-27', source: { title: 'Notice', url: 'https://example.org/n.pdf' } };
    const hike = { ...entry('tm-hike', 'Long Hike', ['Table-Mountain', 'atlantic-west'], { lat: -33.97, lon: 18.39 }, null),
      multiDay: { hike: 'h', days: 2, distanceM: 1, ascentM: 1, sleeps: 1, basis: 'osm' as const, walked: null, publishedDistancesM: null, sleepKind: null, closure } };
    const r = routeAndAreaSources([hike], areas).routes[0];
    expect(r.detail).toBe('Atlantic (West) · Closure notice of 27 May 2026 (may have changed)');
  });
  it("says a route's published closure in its search result, and no update or guide's note", () => {
    const n = { text: 'x', source: 'CapeNature', date: '2025', from: '2025-01-01', until: null, checked: '2026-12-22' };
    const routes = [entry('tm-a', 'A', ['Table-Mountain', 'atlantic-west'], { lat: -33.97, lon: 18.39 }, null),
      entry('tm-b', 'B', ['Table-Mountain', 'atlantic-west'], { lat: -33.97, lon: 18.39 }, null)];
    const notices = [{ ...n, id: 'c', kind: 'closed' as const, routeIds: ['tm-a'] }, { ...n, id: 'g', kind: 'guide' as const, routeIds: ['tm-b'] }];
    const got2 = routeAndAreaSources(routes, areas, notices, new Date('2026-12-22T12:00:00Z')).routes;
    expect(got2.find((r) => r.id === 'tm-a')!.detail).toBe('Atlantic (West) · Closure notice of 2025 (may have changed)');
    expect(got2.find((r) => r.id === 'tm-b')!.detail).toBe('Atlantic (West)');
  });
  it('carries the other names', () => expect(route('hex-1')!.aliases).toEqual(['Waaihoek']));
  it('lists the areas that have routes, with their parent and count', () => {
    expect(got.areas).toEqual([
      { id: 'table-mountain', name: 'Table Mountain', regionId: 'cape-town', detail: '2 routes' },
      { id: 'table-mountain--atlantic-west', name: 'Atlantic (West)', regionId: 'cape-town', detail: 'Table Mountain · 2 routes' }
    ]);
  });
  it('lists every region', () => expect(got.regions.map((r) => r.id).sort()).toEqual(REGIONS.map((r) => r.id).sort()));
});

describe('loadPlaces', () => {
  const file = (name: string) => ({ ok: true, json: async () => ({ landmarks: [{ name, kind: 'hut', lon: 19, lat: -33, text: 't', sources: [] }] }) });
  it("reads every region's landmarks, with what each is", async () => {
    const fetchFn = (async (url: string) => file(url.includes('hex-river') ? 'Thomas Hut' : 'MCSA Hut')) as unknown as typeof fetch;
    const got = await loadPlaces(fetchFn, '/base');
    expect(got).toContainEqual({ name: 'Thomas Hut', kind: 'hut', kindLabel: 'Hut', lon: 19, lat: -33, regionId: 'hex-river' });
    expect(got).toContainEqual({ name: 'MCSA Hut', kind: 'hut', kindLabel: 'Hut', lon: 19, lat: -33, regionId: 'cape-town' });
  });
  it('asks under the base path', async () => {
    const asked: string[] = [];
    await loadPlaces((async (url: string) => { asked.push(url); return file('x'); }) as unknown as typeof fetch, '/KaapSpoor');
    // Three files per region in REGIONS, which region.test.ts pins to tools/tiles/regions.json.
    expect(asked.sort()).toEqual(
      ['landmarks', 'map-names', 'places'].flatMap((k) => REGIONS.map((r) => `/KaapSpoor/data/${k}-${r.id}.json`)).sort()
    );
  });

  describe('with the parks, forests and gardens', () => {
    const garden: PlaceEntry = {
      osmId: 'r2034100', name: 'Kirstenbosch National Botanical Garden', kind: 'garden', about: 'A garden.',
      centre: [18.432, -33.988], lz: 12, sources: [{ title: 'SANBI', url: 'https://www.sanbi.org/' }], checked: '2026-12-21'
    };
    const from = (places: unknown[]) =>
      (async (url: string) =>
        url.endsWith('/places-cape-town.json') ? { ok: true, json: async () => ({ places }) } : { ok: false, status: 404 }) as unknown as typeof fetch;
    const sources = async (list: unknown[]) => ({ routes: [], areas: [], regions: [], places: await loadPlaces(from(list), '') });

    it('finds a place by its name, says what kind it is, and opens its card', async () => {
      const [group] = search('kirsten', await sources([garden]), 'cape-town');
      const hit = group.results[0];
      expect(hit).toMatchObject({ kind: 'place', name: garden.name, detail: 'botanical garden', lon: 18.432, lat: -33.988, regionId: 'cape-town', park: garden });
      const entry = hit.kind === 'place' ? hit.park! : undefined;
      expect(placeCard(entry!, [entry!])).toMatchObject({ title: garden.name, sub: 'Botanical garden', summary: 'A garden.' });
    });
    it('finds nothing new in an empty list', async () => expect(search('kirsten', await sources([]), 'cape-town')).toEqual([]));
    it('leaves out an entry with nowhere to go to', async () =>
      expect((await sources([{ ...garden, centre: undefined }])).places).toEqual([]));
  });

  describe('with the names on the map', () => {
    const names = (list: unknown[]) => ({ ok: true, json: async () => ({ names: list }) });
    const from = (mapNames: unknown[], landmarks: unknown[] = []) =>
      (async (url: string) =>
        !url.includes('hex-river') ? { ok: false, status: 404 }
        : url.includes('map-names') ? names(mapNames)
        : { ok: true, json: async () => ({ landmarks }) }) as unknown as typeof fetch;

    it('adds peaks and kloofs, with a height where the map has one', async () => {
      const got = await loadPlaces(from([{ name: 'Tierkop', kind: 'peak', lon: 19.3, lat: -33.5, ele: 1500 }, { name: 'Boskloof', kind: 'kloof', lon: 19.31, lat: -33.5 }]), '');
      expect(got).toEqual([
        { name: 'Tierkop', kind: 'peak', kindLabel: 'Peak', lon: 19.3, lat: -33.5, regionId: 'hex-river', ele: 1500 },
        { name: 'Boskloof', kind: 'kloof', kindLabel: 'Kloof', lon: 19.31, lat: -33.5, regionId: 'hex-river' }
      ]);
    });

    it('lists a place once when it is both written up and on the map', async () => {
      const got = await loadPlaces(
        from(
          [{ name: 'Thomas Hut', kind: 'hut', lon: 19.4054, lat: -33.5495 }, { name: 'Thomas Hut', kind: 'hut', lon: 19.2, lat: -33.3 }],
          [{ name: 'Thomas Hut', kind: 'hut', lon: 19.40529, lat: -33.54942, text: 't', sources: [] }]
        ),
        ''
      );
      // The written-up hut once, and the other hut of that name far away.
      expect(got.map((p) => [p.name, p.lon])).toEqual([['Thomas Hut', 19.40529], ['Thomas Hut', 19.2]]);
    });

    it('lists a written-up place once when the map calls it something else', async () => {
      const got = await loadPlaces(
        from(
          [{ name: 'Thomas Hut - MCSA', kind: 'hut', lon: 19.4053, lat: -33.5494 }, { name: 'Thomas Spring', kind: 'water', lon: 19.4053, lat: -33.5494 }],
          [{ name: 'Thomas Hut', kind: 'hut', lon: 19.40529, lat: -33.54942, text: 't', sources: [] }]
        ),
        ''
      );
      // The hut once, under its written-up name; the spring beside it is another thing.
      expect(got.map((p) => p.name)).toEqual(['Thomas Hut', 'Thomas Spring']);
    });

    it('still gives the written-up places when the names file is missing', async () => {
      const fetchFn = (async (url: string) =>
        url.includes('map-names') ? { ok: false, status: 404 } : file('MCSA Hut')) as unknown as typeof fetch;
      expect((await loadPlaces(fetchFn, '')).map((p) => p.name)).toEqual(Array(REGIONS.length).fill('MCSA Hut'));
    });
  });
  it('lists a park once when it is written up in both halves of a region group', async () => {
    // The uKhahlamba Drakensberg Park card is in both Drakensberg files; search shows it once.
    const park = { osmId: 'r1443024', name: 'uKhahlamba Drakensberg Park', kind: 'national_park', about: 'a', centre: [29.2, -29.0], sources: [], checked: '2026-12-23' };
    const fetchFn = (async (url: string) =>
      /places-drakensberg-(north|south)\.json$/.test(url) ? { ok: true, json: async () => ({ places: [park] }) } : { ok: false, status: 404 }) as unknown as typeof fetch;
    const got = (await loadPlaces(fetchFn, '')).filter((p) => p.name === 'uKhahlamba Drakensberg Park');
    expect(got.map((p) => p.regionId)).toEqual(['drakensberg-north']);
  });
  it('skips a file that is not there, and keeps the rest', async () => {
    const fetchFn = (async (url: string) => (url.includes('hex-river') ? { ok: false, status: 404 } : file('MCSA Hut'))) as unknown as typeof fetch;
    expect((await loadPlaces(fetchFn, '')).map((p) => p.name)).toEqual(Array(REGIONS.length - 1).fill('MCSA Hut'));
  });
  it('is empty, not an error, with no connection', async () => {
    const fetchFn = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
    expect(await loadPlaces(fetchFn, '')).toEqual([]);
  });
});
