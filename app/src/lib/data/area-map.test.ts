import { describe, it, expect } from 'vitest';
import {
  areaIdOf, areaPathOf, areasWithRoutes, isLoneRoute, routesInArea, areaSummary, levelFor, washIds, pinEntries, trailRouteIds, isFiltering, isPastWashes, faintRouteIds, trailColors,
  type AreaDef, offeredArea, routesLabel } from './area-map';
import type { RouteIndexEntry } from './types';

function entry(id: string, area: string[], over: Partial<RouteIndexEntry> = {}): RouteIndexEntry {
  return { id, title: id, area, coords: null, coordsSource: null, coordsAccuracyM: null, coordsOsm: null,
    mentionedPaths: [],
    hasLine: false,
    grade: null, gradeSource: null, graded: false, time: null, heightGain: null, isFullEntry: true, source: 'mountain-meanders', difficulty: null, ...over };
}

function def(id: string, parent: string | null): AreaDef {
  return { id, name: id, short: id, parent, color: '#000', overview: '', popular: [] };
}

const areas: AreaDef[] = [
  def('table-mountain', null),
  def('peninsula--simonstown', null),
  def('peninsula--noordhoek', null),
  def('table-mountain--atlantic-west', 'table-mountain'),
  def('table-mountain--back-table', 'table-mountain')
];

const side = entry('table-mountain--atlantic-west--a', ['Table-Mountain', 'atlantic-west'], { hasLine: true });
const back = entry('table-mountain--back-table--b', ['Table-Mountain', 'back-table']);
const outlier = entry('peninsula--simonstown--k', ['peninsula', 'simonstown'], {
  coords: { lon: 18.323, lat: -34.148 } as RouteIndexEntry['coords']
});
const other = entry('peninsula--noordhoek--n', ['peninsula', 'noordhoek']);
const all = [side, back, outlier, other];

describe('areaIdOf', () => {
  it('joins the first two slugified segments', () => {
    expect(areaIdOf({ area: ['Table-Mountain', 'atlantic-west'] })).toBe('table-mountain--atlantic-west');
    expect(areaIdOf({ area: ['Table-Mountain'] })).toBe('table-mountain');
  });
  it('goes one level deeper under the Winelands, which is a grouping and not a place to walk', () => {
    expect(areaIdOf({ area: ['cape-country', 'Winelands', 'jonkershoek'] })).toBe('cape-country--winelands--jonkershoek');
    expect(areaIdOf({ area: ['cape-country', 'Winelands'] })).toBe('cape-country--winelands');
    expect(areaIdOf({ area: ['cape-country', 'overberg', 'hermanus'] })).toBe('cape-country--overberg');
  });
  it('gives the part of the guide path that names the area, for filing another route under it', () => {
    expect(areaPathOf({ area: ['cape-country', 'Winelands', 'jonkershoek'] })).toEqual(['cape-country', 'Winelands', 'jonkershoek']);
    expect(areaPathOf({ area: ['Table-Mountain', 'atlantic-west', 'x'] })).toEqual(['Table-Mountain', 'atlantic-west']);
  });
});

describe('routesInArea', () => {
  it('table-mountain includes the sides and the Back Table', () => {
    const ids = routesInArea(all, 'table-mountain').map((e) => e.id);
    expect(ids).toEqual([side.id, back.id]);
  });
  it('membership never reads coords', () => {
    expect(routesInArea(all, 'peninsula--simonstown')).toEqual([outlier]);
  });
});

describe('areaSummary', () => {
  it('counts routes, lines and grade range', () => {
    const es = [
      entry('table-mountain--x--1', ['Table-Mountain', 'x'], { grade: '1 ***', hasLine: true }),
      entry('table-mountain--x--2', ['Table-Mountain', 'x'], { grade: '3 **' }),
      entry('table-mountain--x--3', ['Table-Mountain', 'x'], { grade: '5 ****', hasLine: true })
    ];
    expect(areaSummary(es, 'table-mountain')).toEqual({
      routes: 3, withLines: 2, grades: { low: '1', high: '5' }
    });
  });
  it('gives null grades when none parse', () => {
    expect(areaSummary([entry('table-mountain--x--1', ['Table-Mountain', 'x'], { grade: 'Moderate walk' })], 'table-mountain').grades).toBeNull();
    expect(areaSummary([], 'table-mountain')).toEqual({ routes: 0, withLines: 0, grades: null });
  });
});

describe('levelFor and washIds', () => {
  it('maps ids to levels', () => {
    expect(levelFor('nonsense', areas)).toEqual({ kind: 'top' });
    expect(levelFor(null, areas)).toEqual({ kind: 'top' });
    expect(levelFor('table-mountain', areas)).toEqual({ kind: 'sides' });
    expect(levelFor('peninsula--simonstown', areas)).toEqual({ kind: 'inside', areaId: 'peninsula--simonstown' });
  });
  it('washes top-level areas, then the sides, then nothing', () => {
    expect(washIds({ kind: 'top' }, areas)).toEqual(['table-mountain', 'peninsula--simonstown', 'peninsula--noordhoek']);
    expect(washIds({ kind: 'sides' }, areas)).toEqual(['table-mountain--atlantic-west', 'table-mountain--back-table']);
    expect(washIds({ kind: 'inside', areaId: 'x' }, areas)).toEqual([]);
  });
});

const lined = entry('a--b--lined', ['a', 'b'], { hasLine: true });
const unlined = entry('a--b--unlined', ['a', 'b']);
const linedB = entry('c--d--lined', ['c', 'd'], { hasLine: true });
const unlinedB = entry('c--d--unlined', ['c', 'd']);
const shown = [lined, unlined, linedB, unlinedB];
const top = { kind: 'top' } as const;
const insideA = { kind: 'inside', areaId: 'a--b' } as const;
const ids = (es: RouteIndexEntry[]) => es.map((e) => e.id);
const none = { status: 'all', located: 'all' } as const;

describe('isFiltering', () => {
  it('is false with nothing asked for', () => expect(isFiltering(none)).toBe(false));
  it('is true for a status or location filter', () => {
    expect(isFiltering({ ...none, status: 'done' })).toBe(true);
    expect(isFiltering({ ...none, located: 'unmapped' })).toBe(true);
  });
});

describe('isPastWashes', () => {
  it('is false below the threshold where the region has areas', () =>
    expect(isPastWashes({ zoom: 11.9, washMaxZoom: 12, hasAreas: true })).toBe(false));
  it('is true at the threshold', () =>
    expect(isPastWashes({ zoom: 12, washMaxZoom: 12, hasAreas: true })).toBe(true));
  it("reads the level's own threshold", () =>
    expect(isPastWashes({ zoom: 12.55, washMaxZoom: 13.5, hasAreas: true })).toBe(false));
  it('is true at any zoom in a region with no areas', () =>
    expect(isPastWashes({ zoom: 9, washMaxZoom: 12, hasAreas: false })).toBe(true));
});

describe('trailRouteIds', () => {
  it('draws nothing among the washes', () =>
    expect(trailRouteIds({ level: top, shown, pastWashes: false })).toEqual([]));
  it('draws every lined route past the washes, whatever its area', () =>
    expect(trailRouteIds({ level: top, shown, pastWashes: true })).toEqual([lined.id, linedB.id]));
  it("draws only the entered area's lined routes below the threshold", () =>
    expect(trailRouteIds({ level: insideA, shown, pastWashes: false })).toEqual([lined.id]));
  it('draws the other areas too once past the washes', () =>
    expect(trailRouteIds({ level: insideA, shown, pastWashes: true })).toEqual([lined.id, linedB.id]));
  it('draws nothing with nothing shown', () =>
    expect(trailRouteIds({ level: insideA, shown: [], pastWashes: true })).toEqual([]));
});

describe('pinEntries', () => {
  const pins = (over: Partial<Parameters<typeof pinEntries>[0]>) =>
    ids(pinEntries({ level: top, shown, filtering: false, pastWashes: false, selectedId: null, ...over }));
  it('shows nothing among the washes', () => expect(pins({})).toEqual([]));
  it('past the washes, pins only the routes with no line', () =>
    expect(pins({ pastWashes: true })).toEqual([unlined.id, unlinedB.id]));
  it('filtering pins every match, lined or not, as before', () => {
    expect(pins({ filtering: true })).toEqual(ids(shown));
    expect(pins({ filtering: true, pastWashes: true })).toEqual(ids(shown));
  });
  it("inside an area, pins its routes with no line", () =>
    expect(pins({ level: insideA })).toEqual([unlined.id]));
  it("inside an area past the washes, still only its own: a dot there wears the area's colour", () =>
    expect(pins({ level: insideA, pastWashes: true })).toEqual([unlined.id]));
  it('always includes the selected route, once', () => {
    expect(pins({ selectedId: lined.id })).toEqual([lined.id]);
    expect(pins({ pastWashes: true, selectedId: unlined.id })).toEqual([unlined.id, unlinedB.id]);
  });
  it('ignores a selected route that is not in the region at all', () =>
    expect(pins({ selectedId: 'gone' })).toEqual([]));
  it('includes a selected route the filter hides: a route picked by search is on the map whatever is filtered', () => {
    const filtered = [unlined];
    expect(ids(pinEntries({ level: top, shown: filtered, all: shown, filtering: true, pastWashes: false, selectedId: lined.id })))
      .toEqual([unlined.id, lined.id]);
  });
});

describe('offeredArea', () => {
  const base = { pastWashes: true, level: top, filtering: false, viewArea: 'a--b', areaId: null, routeCount: 3 } as const;
  it('offers the area under the map centre once zoomed past the washes', () => expect(offeredArea(base)).toBe('a--b'));
  it('offers nothing among the washes, inside an area, while filtering, over no area, or for an area with no routes', () => {
    expect(offeredArea({ ...base, pastWashes: false })).toBeNull();
    expect(offeredArea({ ...base, level: insideA, areaId: 'a--b' })).toBeNull();
    expect(offeredArea({ ...base, filtering: true })).toBeNull();
    expect(offeredArea({ ...base, viewArea: null })).toBeNull();
    expect(offeredArea({ ...base, routeCount: 0 })).toBeNull();
  });
  it('never offers the level the reader is already on', () =>
    expect(offeredArea({ ...base, level: { kind: 'sides' }, viewArea: 'table-mountain', areaId: 'table-mountain' })).toBeNull());
});

describe('routesLabel', () => {
  it('counts in words that agree', () => {
    expect(routesLabel(1)).toBe('1 route');
    expect(routesLabel(0)).toBe('0 routes');
    expect(routesLabel(43)).toBe('43 routes');
  });
});

describe('faintRouteIds', () => {
  it('is empty when the toggle is off', () =>
    expect(faintRouteIds({ on: false, shown, drawn: [] })).toEqual([]));
  it('is every lined route not already drawn', () => {
    expect(faintRouteIds({ on: true, shown, drawn: [lined.id] })).toEqual([linedB.id]);
    expect(faintRouteIds({ on: true, shown, drawn: [] })).toEqual([lined.id, linedB.id]);
  });
});

describe('trailColors', () => {
  it("gives each lined route its area's colour and leaves out routes in no coloured area", () =>
    expect(trailColors(shown, { 'a--b': '#111111' })).toEqual({ [lined.id]: '#111111' }));
});

describe('areasWithRoutes', () => {
  const def = (id: string, parent: string | null = null) => ({ id, parent }) as AreaDef;
  const e = (area: string[]) => ({ area }) as RouteIndexEntry;
  it("keeps only the areas this region's routes are in, so a neighbouring map's wash is not drawn or tappable", () => {
    const areas = [def('table-mountain'), def('table-mountain--lions-head', 'table-mountain'), def('peninsula--silvermine'), def('cape-country--winelands--du-toits-kloof-klein-drakenstein')];
    const hex = [e(['hex-river'])];
    expect(areasWithRoutes(areas, hex)).toEqual([]);
    const capeTown = [e(['Table-Mountain', 'lions-head']), e(['peninsula', 'silvermine'])];
    expect(areasWithRoutes(areas, capeTown).map((a) => a.id)).toEqual(['table-mountain', 'table-mountain--lions-head', 'peninsula--silvermine']);
  });
  it("leaves out an area most of whose routes lie outside the region: one route in the overlap does not bring the neighbour's wash", () => {
    const kloof = 'cape-country--winelands--du-toits-kloof-klein-drakenstein';
    const areas = [def(kloof)];
    const inOverlap = e(['cape-country', 'Winelands', 'du-toits-kloof--klein-drakenstein']);
    const elsewhere = [1, 2, 3].map(() => e(['cape-country', 'Winelands', 'du-toits-kloof--klein-drakenstein']));
    const all = [inOverlap, ...elsewhere, e(['hex-river'])];
    expect(areasWithRoutes(areas, [inOverlap, e(['hex-river'])], all)).toEqual([]);
    expect(areasWithRoutes(areas, [inOverlap, ...elsewhere], all).map((a) => a.id)).toEqual([kloof]);
    // Half is enough: an area split evenly between two maps shows on both.
    expect(areasWithRoutes(areas, [inOverlap, elsewhere[0]], all).map((a) => a.id)).toEqual([kloof]);
  });
});

describe('isLoneRoute', () => {
  const defined = new Set(['peninsula--silvermine']);
  const e = (area: string[]) => ({ area }) as RouteIndexEntry;
  it('is a route filed under its region and no area', () => {
    expect(isLoneRoute(e(['hex-river']), 'hex-river', defined)).toBe(true);
  });
  it('is a route whose guide area has no wash, as in a region with a single area', () => {
    expect(isLoneRoute(e(['cape-country', 'cederberg']), 'cederberg', defined)).toBe(true);
  });
  it('is not a route in a defined area, nor one filed directly under a chapter', () => {
    expect(isLoneRoute(e(['peninsula', 'silvermine']), 'cape-town', defined)).toBe(false);
    expect(isLoneRoute(e(['peninsula']), 'cape-town', defined)).toBe(false);
  });
});

describe("the guide's Du Toits Kloof area, whose slug has a double dash", () => {
  it('holds all its routes: each segment is slugified, so the dash collapses to the area id', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const raw = JSON.parse(readFileSync(resolve(__dirname, '../../../../data/routes.json'), 'utf-8')).routes as { area: string[] }[];
    const guide = raw.filter((r) => r.area.includes('du-toits-kloof--klein-drakenstein')) as unknown as RouteIndexEntry[];
    expect(guide.length).toBeGreaterThan(0);
    for (const r of guide) expect(areaIdOf(r)).toBe('cape-country--winelands--du-toits-kloof-klein-drakenstein');
    expect(routesInArea(guide, 'cape-country--winelands--du-toits-kloof-klein-drakenstein')).toHaveLength(guide.length);
  });
});
