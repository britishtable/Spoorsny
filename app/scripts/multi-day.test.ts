import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hikeOf, joinDays, placeWaypoints, withMultiDay, type DayFeature, type MultiDayHikeSpec } from './multi-day';
import { readMultiDay } from './transform';
import type { RouteContent, RouteEntry, RouteIndexEntry } from '../src/lib/data/types';

const day = (hike: string, n: number, coords: number[][], extra: Partial<DayFeature['properties']> = {}): DayFeature => ({
  type: 'Feature',
  properties: {
    hike, day: n, from: `P${n - 1}`, to: `P${n}`, sleep: null, distanceM: 1000 * n, ascentM: 100 * n, descentM: 10 * n,
    basis: 'mapped', parts: [{ basis: 'walked', distanceM: 1000 * n }], ...extra
  },
  geometry: { type: 'LineString', coordinates: coords }
});
const hut = { name: 'Hut', kind: 'hut', lon: 19.01, lat: -33.5 };
const spec = (extra: Partial<MultiDayHikeSpec> = {}): MultiDayHikeSpec => ({
  id: 'trek', name: 'The Trek', basis: 'walked', walked: '2026-12', line: [],
  days: [
    { from: { name: 'Start', lon: 19.0, lat: -33.5 }, to: { name: 'Hut', lon: 19.01, lat: -33.5 }, sleep: hut },
    { from: { name: 'Hut', lon: 19.01, lat: -33.5 }, to: { name: 'End', lon: 19.02, lat: -33.5 }, sleep: null }
  ],
  waypoints: [
    { name: 'Late', lon: 19.019, lat: -33.5 },
    { name: 'Careful!', lon: 19.0049, lat: -33.5001, warning: true }
  ],
  ...extra
});
const days = [
  day('trek', 1, [[19.0, -33.5, 300], [19.005, -33.5, 400], [19.01, -33.5, 500]], { sleep: hut }),
  day('trek', 2, [[19.01, -33.5, 500], [19.015, -33.5, 450], [19.02, -33.5, 400]], { basis: 'approximate' })
];
const entry = (id: string): RouteIndexEntry => ({
  id, title: id, area: ['hex-river'], coords: null, coordsSource: null, coordsAccuracyM: null, coordsOsm: null,
  mentionedPaths: [], hasLine: true, grade: null, gradeSource: null, graded: false, time: null, heightGain: null,
  isFullEntry: false, source: 'openstreetmap', difficulty: null
});
const contentOf = (e: RouteEntry): RouteContent => ({
  ...e, sections: {}, description: '', related: [], attachments: [], photoCount: 0, sourceUrl: '', segments: [], lineStats: null
});
const shapes = { type: 'FeatureCollection' as const, features: [] };

describe('multi-day hikes', () => {
  it('totals a hike as the sum of its days, and counts the nights spent somewhere', () => {
    const h = hikeOf('hex-river', spec(), days);
    expect([h.days, h.distanceM, h.ascentM, h.descentM, h.sleeps]).toEqual([2, 3000, 300, 30, 1]);
    expect(h.dayList.map((d) => d.basis)).toEqual(['mapped', 'approximate']);
    expect(h.walked).toBe('2026-12');
  });

  it('refuses a file whose days were not built', () => {
    expect(() => hikeOf('hex-river', spec(), days.slice(0, 1))).toThrow(/tools\/multi-day\/build.py/);
  });

  it('lists waypoints in walking order, with their day, and keeps a warning a warning', () => {
    const w = placeWaypoints(spec(), days);
    expect(w.map((x) => [x.name, x.day, x.warning])).toEqual([['Careful!', 1, true], ['Late', 2, false]]);
    expect(w[0].offM).toBeLessThan(20);
    expect(w[1].alongM).toBeGreaterThan(w[0].alongM);
  });

  it('says a hike whose line has a gap is partly mapped, counts nothing across the gap, and marks no other hike', () => {
    // Day 2 has no line between its second and third points.
    const gapped = [days[0], day('trek', 2, [[19.01, -33.5, 500], [19.012, -33.5, 450], [19.018, -33.5, 420], [19.02, -33.5, 400]], { gaps: [1] })];
    const h = hikeOf('hex-river', spec(), gapped);
    expect(h.partial).toBe(true);
    expect(h.dayList.map((d) => d.partial)).toEqual([undefined, true]);
    expect('partial' in hikeOf('hex-river', spec(), days)).toBe(false);
    // 'Late' is past the gap: its distance along is short of the straight walk by the gap's 560 m or so.
    const whole = placeWaypoints(spec(), [days[0], day('trek', 2, gapped[1].geometry.coordinates)]).find((w) => w.name === 'Late')!;
    const cut = placeWaypoints(spec(), gapped).find((w) => w.name === 'Late')!;
    expect(whole.alongM - cut.alongM).toBeGreaterThan(500);
    expect(whole.alongM - cut.alongM).toBeLessThan(620);
  });

  it('refuses a hike with a gap that has no route line of its own, which would be drawn across the gap', () => {
    const gapped = [days[0], day('trek', 2, [[19.01, -33.5, 500], [19.012, -33.5, 450], [19.018, -33.5, 420], [19.02, -33.5, 400]], { gaps: [1] })];
    const regions = (route?: string) => [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec(route ? { route } : {})] }, days: { type: 'FeatureCollection' as const, features: gapped } }];
    expect(() => withMultiDay({ index: [], content: [], lines: [], shapes, regions: regions() })).toThrow(/gap/);
    const bare = { ...entry('guide-1'), hasLine: false };
    expect(() => withMultiDay({ index: [bare], content: [contentOf(bare)], lines: [], shapes, regions: regions('guide-1') })).toThrow(/gap/);
    const osm = entry('osm-1');
    const got = withMultiDay({ index: [osm], content: [contentOf(osm)], lines: [], shapes, regions: regions('osm-1') });
    expect((got.index[0] as RouteIndexEntry & { multiDay: { partial?: boolean } }).multiDay.partial).toBe(true);
  });

  it('joins the days into one line, each meeting point once', () => {
    expect(joinDays(days)).toHaveLength(5);
  });

  it('makes a hike with no route its own entry, with its line drawn among the route lines', () => {
    const got = withMultiDay({
      index: [], content: [], lines: [], shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec()] }, days: { type: 'FeatureCollection', features: days } }]
    });
    const [e] = got.index as (RouteIndexEntry & { multiDay: { days: number } })[];
    expect(e.id).toBe('hex-river--trek');
    expect(e.title).toBe('The Trek');
    expect(e.area).toEqual(['hex-river']);
    expect(e.multiDay.days).toBe(2);
    const [c] = got.content as (RouteContent & { multiDay: { dayList: unknown[] } })[];
    expect(c.lineStats).toEqual({ distanceM: 3000, ascentM: 300 });
    expect(c.multiDay.dayList).toHaveLength(2);
    expect(got.lines).toHaveLength(1);
    // A day drawn from a guess makes the whole line dashed.
    expect(got.lines[0].properties).toMatchObject({ routeId: 'hex-river--trek', role: 'main', basis: 'approximate' });
    expect(got.dayLines.get('hex-river')!.features.every((f) => f.properties.routeId === 'hex-river--trek')).toBe(true);
  });

  it('adds a hike that names its route to that entry, with no second entry or line', () => {
    const osm = entry('osm-1');
    const got = withMultiDay({
      index: [osm], content: [contentOf(osm)], lines: [], shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec({ route: 'osm-1' })] }, days: { type: 'FeatureCollection', features: days } }]
    });
    expect(got.index).toHaveLength(1);
    expect(got.lines).toHaveLength(0);
    expect((got.index[0] as RouteIndexEntry & { multiDay: { hike: string } }).multiDay.hike).toBe('trek');
    expect(got.index[0].title).toBe('osm-1');
    expect(got.content[0].lineStats).toEqual({ distanceM: 3000, ascentM: 300 });
    expect(got.dayLines.get('hex-river')!.features[0].properties.routeId).toBe('osm-1');
  });

  it('gives a route with no line of its own the hike\'s whole line when the hike names it', () => {
    const guide = { ...entry('guide-1'), hasLine: false };
    const got = withMultiDay({
      index: [guide], content: [{ ...contentOf(guide), segments: [] }], lines: [], shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec({ route: 'guide-1' })] }, days: { type: 'FeatureCollection', features: days } }]
    });
    expect(got.index).toHaveLength(1);
    expect(got.index[0].hasLine).toBe(true);
    expect(got.lines).toHaveLength(1);
    expect(got.lines[0].properties).toMatchObject({ routeId: 'guide-1', segmentId: 'guide-1/main/main', role: 'main' });
    expect(got.content[0].segments).toEqual([{ segmentId: 'guide-1/main/main', role: 'main', name: null, note: null }]);
  });

  it('folds the old entries a hike lists into it: one entry per hike, their lines gone too', () => {
    const [d1, d2, other] = [entry('osm-d1'), entry('osm-d2'), entry('osm-other')];
    const line = (routeId: string) => ({ type: 'Feature' as const, properties: { routeId, segmentId: `${routeId}/main/main`, role: 'main', basis: 'mapped' }, geometry: { type: 'LineString' as const, coordinates: [[19, -33.5], [19.01, -33.5]] } });
    const got = withMultiDay({
      index: [d1, d2, other], content: [d1, d2, other].map(contentOf), lines: [line('osm-d1'), line('osm-d2'), line('osm-other')] as never, shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec({ folds: ['osm-d1', 'osm-d2'] })] }, days: { type: 'FeatureCollection', features: days } }]
    });
    expect(got.index.map((e) => e.id).sort()).toEqual(['hex-river--trek', 'osm-other']);
    expect(got.content.map((e) => e.id).sort()).toEqual(['hex-river--trek', 'osm-other']);
    expect(got.lines.map((l) => l.properties.routeId).sort()).toEqual(['hex-river--trek', 'osm-other']);
  });

  it('refuses to fold an entry that is not listed, or the hike itself', () => {
    const osm = entry('osm-1');
    const run = (folds: string[], route?: string) => () => withMultiDay({
      index: [osm], content: [contentOf(osm)], lines: [], shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec({ folds, route })] }, days: { type: 'FeatureCollection', features: days } }]
    });
    expect(run(['osm-9'])).toThrow(/fold osm-9/);
    expect(run(['osm-1'], 'osm-1')).toThrow(/fold osm-1/);
  });

  it('keeps each region its own hikes and day lines, a hike outside the Hex included', () => {
    const got = withMultiDay({
      index: [], content: [], lines: [], shapes,
      regions: [
        { regionId: 'hex-river', file: { region: 'hex-river', hikes: [] }, days: { type: 'FeatureCollection', features: [] } },
        { regionId: 'cape-winelands', file: { region: 'cape-winelands', hikes: [spec()] }, days: { type: 'FeatureCollection', features: days } }
      ]
    });
    expect(got.index.map((e) => [e.id, e.area])).toEqual([['cape-winelands--trek', ['cape-winelands']]]);
    expect((got.content[0] as RouteContent & { multiDay: { region: string } }).multiDay.region).toBe('cape-winelands');
    expect(got.dayLines.get('hex-river')!.features).toEqual([]);
    expect(got.dayLines.get('cape-winelands')!.features.map((f) => f.properties.routeId)).toEqual(['cape-winelands--trek', 'cape-winelands--trek']);
  });

  it('fails on a route that does not exist', () => {
    expect(() => withMultiDay({
      index: [], content: [], lines: [], shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec({ route: 'osm-9' })] }, days: { type: 'FeatureCollection', features: days } }]
    })).toThrow(/no route osm-9/);
  });

  it('reads nothing for a region with no file, and refuses a file that was never built', () => {
    const dir = mkdtempSync(join(tmpdir(), 'multi-day-'));
    expect(readMultiDay(dir, 'cape-town')).toEqual({ file: { region: 'cape-town', hikes: [] }, days: { type: 'FeatureCollection', features: [] } });
    writeFileSync(join(dir, 'multi-day-cape-town.json'), JSON.stringify({ region: 'cape-town', hikes: [] }));
    expect(() => readMultiDay(dir, 'cape-town')).toThrow(/build.py/);
  });

  it('builds the committed Hex hikes: four days of the traverse, and Arangieskop on its OSM route', () => {
    const data = resolve(__dirname, '../../data');
    const { file, days: built } = readMultiDay(data, 'hex-river');
    const traverse = hikeOf('hex-river', file.hikes.find((h) => h.id === 'hex-traverse')!, built.features.filter((f) => f.properties.hike === 'hex-traverse'));
    expect(traverse.dayList.map((d) => [d.from, d.to])).toEqual([
      ['Thomas Hut car park (Fairy Glen)', 'Thomas Hut'], ['Thomas Hut', 'Perry Refuge'],
      ['Perry Refuge', 'Hoare Hut'], ['Hoare Hut', 'Waaihoek car park']
    ]);
    expect(traverse.sleeps).toBe(3);
    expect(traverse.distanceM).toBeGreaterThan(24_500);
    expect(traverse.waypoints.filter((w) => w.warning)).toHaveLength(2);
    const arangieskop = file.hikes.find((h) => h.id === 'arangieskop')!;
    expect(arangieskop.route).toBe('osm-14139322');
    // The traverse keeps what its line measures; Arangieskop's days carry the figures its source publishes.
    expect(traverse.dayList.every((d) => d.published === null)).toBe(true);
    expect([traverse.publishedDistancesM, traverse.sleepKind]).toEqual([null, null]);
    // Perry Refuge is an emergency shelter, as its write-up says: the nights are not all huts.
    expect(traverse.dayList.map((d) => d.sleep?.kind ?? null)).toEqual(['hut', 'shelter', 'hut', null]);
    const a = hikeOf('hex-river', arangieskop, built.features.filter((f) => f.properties.hike === 'arangieskop'));
    expect(a.dayList.map((d) => d.published?.distanceM)).toEqual([9500, 11400]);
    expect(a.dayList[0].published!.source.url).toBe('https://www.robertsonr62.com/product-page/arangieskop-hiking-trail');
    expect(a.publishedDistancesM).toEqual([9500, 11400]);
  });

  it("carries a day's published distance, and lists them for the hike only when every day has one", () => {
    const src = { title: 'Page', url: 'https://example.org/' };
    const both = spec({ days: spec().days.map((d, i) => ({ ...d, published: { distanceM: 1500 * (i + 1), source: src } })) });
    const h = hikeOf('hex-river', both, days);
    expect(h.dayList.map((d) => d.published)).toEqual([{ distanceM: 1500, source: src }, { distanceM: 3000, source: src }]);
    expect(h.publishedDistancesM).toEqual([1500, 3000]);
    expect(h.distanceM).toBe(3000);
    const one = spec({ days: [{ ...spec().days[0], published: { distanceM: 1500, source: src } }, spec().days[1]] });
    expect(hikeOf('hex-river', one, days).publishedDistancesM).toBeNull();
  });

  it('names the kind of place every night is spent in, or none when they differ', () => {
    expect(hikeOf('hex-river', spec(), days).sleepKind).toBe('hut');
    const camp = { ...hut, kind: 'camp' };
    const mixed = [days[0], day('trek', 2, days[1].geometry.coordinates, { sleep: camp })];
    const s = spec({ days: [spec().days[0], { ...spec().days[1], sleep: camp }] });
    expect(hikeOf('hex-river', s, mixed).sleepKind).toBeNull();
  });

  it("carries a closure in the managing body's words to the hike and its list entry, and none when there is none", () => {
    const closure = { text: "Area B, 'Closed for day and overnight hiking until December 2026.'", date: '2026-05-27',
      source: { title: 'Post flood updates, May 2026 - CapeNature', url: 'https://example.org/notice.pdf' } };
    expect(hikeOf('hex-river', spec(), days).closure).toBeNull();
    expect(hikeOf('hex-river', spec({ closure }), days).closure).toEqual(closure);
    const got = withMultiDay({
      index: [], content: [], lines: [], shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec({ closure })] }, days: { type: 'FeatureCollection', features: days } }]
    });
    expect(got.index[0].multiDay?.closure).toEqual(closure);
  });

  it("carries a day's note in its source's words, and none on a day without one", () => {
    const src = { title: 'Page', url: 'https://example.org/' };
    const s = spec({ days: [{ ...spec().days[0], note: { text: '(14–17.5km; 7 hours)', source: src } }, spec().days[1]] });
    expect(hikeOf('hex-river', s, days).dayList.map((d) => d.note)).toEqual([{ text: '(14–17.5km; 7 hours)', source: src }, null]);
  });

  it('puts the new summary fields on the index entry', () => {
    const got = withMultiDay({
      index: [], content: [], lines: [], shapes,
      regions: [{ regionId: 'hex-river', file: { region: 'hex-river', hikes: [spec()] }, days: { type: 'FeatureCollection', features: days } }]
    });
    expect(got.index[0].multiDay).toMatchObject({ publishedDistancesM: null, sleepKind: 'hut', sleeps: 1 });
  });
});
