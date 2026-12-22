import { describe, expect, it } from 'vitest';
import { trailRoutes, type NetworkInput } from './trails';
import type { RouteIndexEntry } from '../src/lib/data/types';
import type { TrailNote } from '../src/lib/map/trail-notes';

const square = (id: string, w: number, s: number, e: number, n: number) => ({
  type: 'Feature' as const,
  properties: { areaId: id, parent: null },
  geometry: { type: 'Polygon' as const, coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] }
});
// A big area and a small one inside it: a midpoint inside both belongs to the small one.
const shapes = {
  type: 'FeatureCollection' as const,
  features: [square('table-mountain', 18.0, -34.5, 18.5, -33.5), square('table-mountain--lions-head', 18.38, -33.95, 18.4, -33.93)]
};

const guide = (id: string, title: string, area: string[], hasLine = true): RouteIndexEntry => ({
  id, title, area, coords: null, coordsSource: null, coordsAccuracyM: null, coordsOsm: null,
  mentionedPaths: [], hasLine, grade: '1', gradeSource: 'label', graded: true, time: null,
  heightGain: null, isFullEntry: true, source: 'mountain-meanders', difficulty: null
});
const guides = [
  guide('table-mountain--lions-head--x', 'X', ['Table-Mountain', 'lions-head']),
  guide('table-mountain--atlantic-west--diagonal-route', 'Diagonal Route', ['Table-Mountain', 'atlantic-west']),
  guide('peninsula--hout-bay--twelve-apostles-path', 'Twelve Apostles Path', ['peninsula', 'hout-bay'], false),
  guide('table-mountain--top', 'Top', ['Table-Mountain'])
];

const line = (props: Record<string, unknown>, coords: number[][]) => ({
  type: 'Feature' as const, properties: props, geometry: { type: 'LineString' as const, coordinates: coords }
});
const osm = (rel: number, name: string, coords: number[][], extra: Record<string, unknown> = {}) =>
  line({ id: `osm-${rel}`, route: `osm-${rel}`, name, osmRelation: rel, basis: 'osm', routeBasis: 'osm', ...extra }, coords);

const cape: NetworkInput = {
  regionId: 'cape-town',
  features: [
    // Two pieces of one relation, inside Lion's Head.
    { ...osm(1, 'Lions Path', [[18.385, -33.94, 300], [18.386, -33.94, 350]], { sac: 'mountain_hiking' }), properties: { id: 'osm-1-1', route: 'osm-1', name: 'Lions Path', osmRelation: 1, sac: 'mountain_hiking', basis: 'osm' } },
    { ...osm(1, 'Lions Path', [[18.39, -33.94, 350], [18.393, -33.94, 400]]), properties: { id: 'osm-1-2', route: 'osm-1', name: 'Lions Path', osmRelation: 1, sac: 'mountain_hiking', basis: 'osm' } },
    osm(2, 'Diagonal Route', [[18.39, -33.97], [18.391, -33.971]]),
    osm(3, 'Apostles Path', [[18.36, -34.0], [18.361, -34.01]]),
    osm(4, 'Sea Point Promenade', [[18.6, -33.9], [18.61, -33.91]], { website: 'https://example.org/promenade' }),
    osm(5, 'Top Walk', [[18.42, -33.96], [18.421, -33.961]])
  ]
};
const hex: NetworkInput = {
  regionId: 'hex-river',
  features: [
    line({ id: 'pells-perry-1', route: 'pells-perry', name: 'Pells Hut → Perry Refuge', from: 'Pells Hut', to: 'Croquet Green', source: 'SummitPost', note: 'No water.', basis: 'osm', routeBasis: 'mixed' }, [[19.6, -33.4, 1500], [19.61, -33.4, 1600]]),
    line({ id: 'pells-perry-2', route: 'pells-perry', name: 'Pells Hut → Perry Refuge', from: 'Croquet Green', to: 'Perry Refuge', source: 'SummitPost', basis: 'approximate', routeBasis: 'mixed' }, [[19.61, -33.4, 1600], [19.62, -33.4, 1550]])
  ]
};
const notes = { 'cape-town': [{ osmRelation: 1, name: 'Lions Path', text: 'A sourced note about the path.', sources: [{ title: 'A page', url: 'https://a.example/x' }] }] };
const sameAs = { 'peninsula--hout-bay--twelve-apostles-path': 3 };

const run = () => trailRoutes({ networks: [cape, hex], shapes, guides, sameAs, notes });
const entry = (id: string) => run().entries.find((e) => e.id === id);

describe('trailRoutes', () => {
  it("gives a merged guide route the network's name as another name, when it differs", () => {
    expect(run().aliases.get('peninsula--hout-bay--twelve-apostles-path')).toEqual(['Apostles Path']);
  });
  it('gives no other name when the network route has none of its own', () => {
    const unnamed: NetworkInput = { regionId: 'cape-town', features: [{ ...osm(3, 'x', [[18.36, -34.0], [18.361, -34.01]]), properties: { id: 'osm-3', route: 'osm-3', osmRelation: 3, basis: 'osm' } }] };
    const got = trailRoutes({ networks: [unnamed], shapes, guides, sameAs, notes });
    expect(got.merged.has('peninsula--hout-bay--twelve-apostles-path')).toBe(true);
    expect(got.aliases.has('peninsula--hout-bay--twelve-apostles-path')).toBe(false);
  });
  it('gives no other name when the titles are the same, or the route is not merged', () => {
    expect(run().aliases.has('table-mountain--atlantic-west--diagonal-route')).toBe(false);
    expect(run().aliases.has('table-mountain--lions-head--x')).toBe(false);
    expect(run().aliases.has('osm-1')).toBe(false);
  });

  it('marks a route with an approximate leg as approximate on every line it draws', () => {
    const lines = run().lines.filter((l) => l.properties.routeId === 'hex-river--pells-perry');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.properties.basis === 'approximate')).toBe(true);
  });

  it('marks a route on mapped paths as mapped', () => {
    const lines = run().lines.filter((l) => l.properties.routeId === 'osm-1');
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.properties.basis === 'mapped')).toBe(true);
  });

  it('makes one entry per OSM relation, however many pieces it has', () => {
    expect(run().entries.filter((e) => e.id === 'osm-1')).toHaveLength(1);
  });

  it('measures the longest connected stretch, the one a walker follows', () => {
    const c = run().content.find((x) => x.id === 'osm-1')!;
    expect(c.lineStats!.ascentM).toBe(50);
    expect(c.lineStats!.distanceM).toBeGreaterThan(250);
    expect(c.lineStats!.distanceM).toBeLessThan(300);
    expect(c.segments).toEqual([{ segmentId: 'osm-1/main/main', role: 'main', name: null, note: null }]);
  });

  it('joins pieces that meet end to end into one stretch', () => {
    const c = run().content.find((x) => x.id === 'hex-river--pells-perry')!;
    expect(c.lineStats!.ascentM).toBe(100);
    expect(run().lines.filter((l) => l.properties.routeId === 'hex-river--pells-perry')).toHaveLength(1);
  });

  it('files a route in the smallest area holding its midpoint, in the guide area names', () => {
    expect(entry('osm-1')!.area).toEqual(['Table-Mountain', 'lions-head']);
    expect(entry('osm-5')!.area).toEqual(['Table-Mountain']);
  });

  it('keeps a route outside every area as a lone route of its region', () => {
    expect(entry('osm-4')!.area).toEqual(['cape-town']);
  });

  it('labels its source and gives OSM difficulty', () => {
    expect(entry('osm-1')).toMatchObject({ source: 'openstreetmap', difficulty: 'Mountain hiking (SAC T2)', grade: null, hasLine: true });
    expect(entry('osm-1')!.coords).not.toBeNull();
    expect(entry('osm-1')!.coordsSource).toBe('line');
  });

  it('merges an exact title match and a confirmed same-as into the guide route, not a new entry', () => {
    const r = run();
    expect(r.entries.find((e) => e.id === 'osm-2')).toBeUndefined();
    expect(r.entries.find((e) => e.id === 'osm-3')).toBeUndefined();
    expect(r.merged.get('table-mountain--atlantic-west--diagonal-route')!.osmRelation).toBe(2);
    expect(r.merged.get('peninsula--hout-bay--twelve-apostles-path')!.osmRelation).toBe(3);
  });

  it('gives a merged guide route the OSM line only when it has no drawn line of its own', () => {
    const ids = new Set(run().lines.map((l) => l.properties.routeId));
    expect(ids.has('peninsula--hout-bay--twelve-apostles-path')).toBe(true);
    expect(ids.has('table-mountain--atlantic-west--diagonal-route')).toBe(false);
    expect(run().mergedStats.has('peninsula--hout-bay--twelve-apostles-path')).toBe(true);
    expect(run().mergedStats.has('table-mountain--atlantic-west--diagonal-route')).toBe(false);
  });

  it('writes the main stretch as the plan segment and the other pieces as plain lines of the route', () => {
    const mine = run().lines.filter((l) => l.properties.routeId === 'osm-1');
    expect(mine.map((l) => l.properties.role ?? null).sort()).toEqual(['main', null].sort());
  });

  it('attaches sourced notes by relation and the route links', () => {
    const c = run().content.find((x) => x.id === 'osm-1')!;
    expect(c.trail!.notes).toEqual([{ text: 'A sourced note about the path.', sources: [{ title: 'A page', url: 'https://a.example/x' }] }]);
    expect(run().content.find((x) => x.id === 'osm-4')!.trail!.links.map((l) => l.title)).toEqual(['Route website', 'On OpenStreetMap']);
  });

  it('makes a hand-built Hex route a kaapspoor route of its region, legs and basis kept', () => {
    const c = run().content.find((x) => x.id === 'hex-river--pells-perry')!;
    expect(c).toMatchObject({ source: 'kaapspoor', area: ['hex-river'], title: 'Pells Hut → Perry Refuge' });
    expect(c.trail!.basis).toBe('mixed');
    expect(c.trail!.legs).toEqual([
      { from: 'Pells Hut', to: 'Croquet Green', note: 'No water.', approximate: false },
      { from: 'Croquet Green', to: 'Perry Refuge', note: null, approximate: true }
    ]);
    expect(c.trail!.sourceText).toBe('SummitPost');
  });

  it('maps every network feature to the route it opens', () => {
    const m = run().routeOf;
    expect(m.get('cape-town')!.get('osm-1')).toBe('osm-1');
    expect(m.get('cape-town')!.get('osm-2')).toBe('table-mountain--atlantic-west--diagonal-route');
    expect(m.get('hex-river')!.get('pells-perry')).toBe('hex-river--pells-perry');
  });
});

describe('trailRoutes: a named OSM path', () => {
  const path = (way: number, name: string, coords: number[][], extra: Record<string, unknown> = {}) =>
    line({ id: `osm-way-${way}`, route: `osm-way-${way}`, name, osmWay: way, source: `OpenStreetMap way ${way}`, basis: 'osm', routeBasis: 'osm', ...extra }, coords);
  const here = { ...guide('peninsula--silvermine--echo-valley', 'Echo Valley', ['peninsula', 'silvermine']), coords: { lat: -34.1, lon: 18.43, zoom: 14 } };
  const far = { ...guide('cape-country--winelands--diagonal-route', 'Kloof Path', ['cape-country', 'winelands']), coords: { lat: -33.95, lon: 19.0, zoom: 14 } };
  const net = (regionId: string, features: NetworkInput['features']): NetworkInput => ({ regionId, features });
  const go = (networks: NetworkInput[]) => trailRoutes({ networks, shapes, guides: [...guides, here, far], sameAs: {}, notes: {} });

  it('is an OpenStreetMap route under its way, with the way as its page and no legs', () => {
    const r = go([net('cape-town', [path(9, 'Kloof Path', [[18.385, -33.94, 300], [18.386, -33.94, 350]], { sac: 'hiking' })])]);
    const e = r.entries.find((x) => x.id === 'osm-way-9')!;
    expect([e.title, e.source, e.difficulty, e.area]).toEqual(['Kloof Path', 'openstreetmap', 'Hiking (SAC T1)', ['Table-Mountain', 'lions-head']]);
    const c = r.content.find((x) => x.id === 'osm-way-9')!;
    expect(c.sourceUrl).toBe('https://www.openstreetmap.org/way/9');
    expect([c.trail!.osmWay, c.trail!.osmRelation, c.trail!.legs, c.trail!.sourceText]).toEqual([9, null, [], null]);
    expect(c.trail!.links).toEqual([{ title: 'On OpenStreetMap', host: 'OpenStreetMap', url: 'https://www.openstreetmap.org/way/9' }]);
  });

  it('carries the sourced note written for its way, and never a relation note of the same number', () => {
    const sources = [{ title: 'A page', url: 'https://a.example/x' }];
    const f = path(9, 'Kloof Path', [[18.385, -33.94], [18.386, -33.94]]);
    const withNotes = (list: TrailNote[]) =>
      trailRoutes({ networks: [net('cape-town', [f])], shapes, guides, sameAs: {}, notes: { 'cape-town': list } }).content.find((x) => x.id === 'osm-way-9')!.trail!.notes;
    expect(withNotes([{ osmWay: 9, name: 'Kloof Path', text: 'A note about the path.', sources }])).toEqual([{ text: 'A note about the path.', sources }]);
    expect(withNotes([{ osmRelation: 9, name: 'Another', text: 'A note about a relation.', sources }])).toEqual([]);
  });

  it('is not merged into a guide route of the same title in another region', () => {
    const r = go([net('cape-town', [path(9, 'Kloof Path', [[18.385, -33.94], [18.386, -33.94]])])]);
    expect(r.entries.map((e) => e.id)).toEqual(['osm-way-9']);
    expect(r.merged.size).toBe(0);
  });

  it("is left out where the guide has a route of the same title in its own region: a path is rarely the whole route, and must not answer taps on the guide's line", () => {
    const r = go([net('cape-town', [path(9, 'Echo Valley', [[18.43, -34.1], [18.431, -34.1]])])]);
    expect(r.entries).toEqual([]);
    expect(r.merged.size).toBe(0);
    expect(r.lines).toEqual([]);
    expect(r.routeOf.get('cape-town')!.has('osm-way-9')).toBe(false);
  });

  it("takes the title written for it where OSM's name is not one a reader would say", () => {
    const f = path(9, 'FarmersCliffsWalkMiddle', [[18.385, -33.94], [18.386, -33.94]]);
    const r = trailRoutes({ networks: [net('cape-town', [f])], shapes, guides, sameAs: {}, notes: {}, titles: { 'osm-way-9': "Farmer's Cliffs walk (middle)" } });
    expect(r.entries.map((e) => e.title)).toEqual(["Farmer's Cliffs walk (middle)"]);
    expect(r.content.map((c) => c.title)).toEqual(["Farmer's Cliffs walk (middle)"]);
  });

  it('throws on a title written for a route the network does not make', () => {
    const f = path(9, 'Kloof Path', [[18.385, -33.94], [18.386, -33.94]]);
    expect(() => trailRoutes({ networks: [net('cape-town', [f])], shapes, guides, sameAs: {}, notes: {}, titles: { 'osm-way-8': 'Gone' } }))
      .toThrow('osm-way-8');
  });

  it('is one route when two overlapping regions both hold it', () => {
    const f = path(9, 'Kloof Path', [[18.385, -33.94], [18.386, -33.94]]);
    const r = go([net('cape-town', [f]), net('hex-river', [f])]);
    expect(r.entries.map((e) => e.id)).toEqual(['osm-way-9']);
    expect(r.lines).toHaveLength(1);
    expect(r.routeOf.get('hex-river')!.get('osm-way-9')).toBe('osm-way-9');
  });
});

