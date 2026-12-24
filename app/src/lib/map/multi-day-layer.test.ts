import { describe, expect, it } from 'vitest';
import {
  DAY_COLOURS, HIKE_ALL_SOURCE, HIKE_LINE_SOURCE, HIKE_POINT_SOURCE, NIGHT_INK, OVERVIEW_COLOUR, WARNING_COLOUR, dayBounds, dayColour, dayLayers, hikeOverviewFeatures, overviewLayers,
  dayLineFeatures, hikePointFeatures
} from './multi-day-layer';
import type { DayCollection, DayFeature, MultiDayHike } from '$lib/data/multi-day';

const day = (n: number, routeId: string, coords: number[][], basis: 'mapped' | 'approximate' = 'mapped'): DayFeature => ({
  type: 'Feature',
  properties: {
    hike: 'h', day: n, from: `P${n - 1}`, to: `P${n}`, distanceM: 1000, ascentM: 10, descentM: 5, basis, parts: [], routeId,
    sleep: n < 3 ? { name: `Hut ${n}`, kind: 'hut', lon: coords[coords.length - 1][0], lat: coords[coords.length - 1][1] } : null
  },
  geometry: { type: 'LineString', coordinates: coords }
});
const days: DayCollection = {
  type: 'FeatureCollection',
  features: [
    day(1, 'r', [[19, -33, 100], [19.01, -33, 200], [19.02, -33.01, 300]]),
    day(2, 'r', [[19.02, -33.01, 300], [19.03, -33.02, 250]], 'approximate'),
    day(3, 'r', [[19.03, -33.02, 250], [19.04, -33.03, 100]]),
    day(1, 'other', [[18, -34], [18.1, -34]])
  ]
};

// Relative luminance and contrast, as WCAG defines them.
const lum = (h: string) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('day colours', () => {
  it('are five, all different', () => expect(new Set(DAY_COLOURS).size).toBe(5));

  it.each(['#f4f1ea', '#a9bd8c', '#c3d0a6', '#a8c8e0', '#d8d2ca'])('each stands 3:1 against the map at %s', (ground) => {
    for (const c of DAY_COLOURS) expect(contrast(c, ground)).toBeGreaterThanOrEqual(3);
  });

  it('carry a white number at 4.5:1, as do the night and warning marks', () => {
    for (const c of [...DAY_COLOURS, NIGHT_INK, WARNING_COLOUR]) expect(contrast(c, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });

  it('go round again past the fifth day', () => {
    expect(dayColour(1)).toBe(DAY_COLOURS[0]);
    expect(dayColour(6)).toBe(DAY_COLOURS[0]);
  });
});

describe('the day lines', () => {
  it("are the hike's own days only, each in its colour and numbered", () => {
    const got = dayLineFeatures(days, 'r', null);
    expect(got.features.map((f) => f.properties.day)).toEqual([1, 2, 3]);
    expect(got.features.map((f) => f.properties.colour)).toEqual(DAY_COLOURS.slice(0, 3));
    expect(got.features.map((f) => f.properties.label)).toEqual(['1', '2', '3']);
    expect(got.features.every((f) => f.properties.emphasis === 'none')).toBe(true);
  });

  it('keep a guessed day dashed whatever its colour', () =>
    expect(dayLineFeatures(days, 'r', null).features.map((f) => f.properties.basis)).toEqual(['mapped', 'approximate', 'mapped']));

  it('bring the chosen day forward and set the others back', () =>
    expect(dayLineFeatures(days, 'r', 2).features.map((f) => f.properties.emphasis)).toEqual(['other', 'chosen', 'other']));

  it('are nothing for no hike', () => expect(dayLineFeatures(days, null, null).features).toEqual([]));

  it('draw nothing across a gap in a day: the day is two lines, both its own', () => {
    const gapped = day(1, 'g', [[19, -33, 100], [19.01, -33, 200], [19.05, -33, 300], [19.06, -33, 250]]);
    gapped.properties.gaps = [1];
    const f = dayLineFeatures({ type: 'FeatureCollection', features: [gapped] }, 'g', null).features;
    expect(f.map((x) => [x.properties.day, x.geometry.coordinates.map((c) => c[0])])).toEqual([[1, [19, 19.01]], [1, [19.05, 19.06]]]);
    const all = hikeOverviewFeatures({ type: 'FeatureCollection', features: [gapped] }, ['g'], null, { g: 'Gapped' }).features;
    expect(all.filter((x) => x.geometry.type === 'LineString').map((x) => (x.geometry.coordinates as number[][]).map((c) => c[0]))).toEqual([[19, 19.01], [19.05, 19.06]]);
    expect(all.filter((x) => x.geometry.type === 'Point')).toHaveLength(1);
  });
});

describe('the points', () => {
  const hike = {
    waypoints: [
      { name: 'Brodie Gully', lon: 19.015, lat: -33.005, note: null, warning: false, day: 1, alongM: 900, offM: 3 },
      { name: "Don't go here by mistake!", lon: 19.025, lat: -33.015, note: null, warning: true, day: 2, alongM: 1500, offM: 4 }
    ]
  } as unknown as MultiDayHike;

  it('number each day at its middle, mark each night where it is spent, and put the waypoints in', () => {
    const got = hikePointFeatures(days, 'r', hike).features.map((f) => f.properties);
    expect(got.filter((p) => p.kind === 'day').map((p) => [p.label, p.colour])).toEqual([['1', DAY_COLOURS[0]], ['2', DAY_COLOURS[1]], ['3', DAY_COLOURS[2]]]);
    expect(got.filter((p) => p.kind === 'night').map((p) => [p.label, p.name])).toEqual([['1', 'Night 1 · Hut 1'], ['2', 'Night 2 · Hut 2']]);
    expect(got.filter((p) => p.kind === 'waypoint').map((p) => p.name)).toEqual(['Brodie Gully']);
    expect(got.filter((p) => p.kind === 'warning').map((p) => [p.name, p.label])).toEqual([["Don't go here by mistake!", '!']]);
  });

  it("put a day's number on its line's middle point", () => {
    const one = hikePointFeatures(days, 'r', null).features.find((f) => f.properties.kind === 'day')!;
    expect(one.geometry.coordinates).toEqual([19.01, -33]);
  });
});

describe('framing a day', () => {
  it('is the box round its line', () =>
    expect(dayBounds(days.features[0].geometry.coordinates)).toEqual([[19, -33.01], [19.02, -33]]));
});

describe('the layers', () => {
  const layers = dayLayers();
  it('read the two sources', () => {
    expect(new Set(layers.map((l) => (l as { source: string }).source))).toEqual(new Set([HIKE_LINE_SOURCE, HIKE_POINT_SOURCE]));
  });
  it('dash a guessed day and draw a mapped one solid', () => {
    const line = layers.find((l) => l.id === 'hike-day-line')!;
    expect(JSON.stringify(line.paint)).toContain('approximate');
  });
});

describe('every hike, under the purpose', () => {
  it("draws each listed hike's days as its whole line, named, and leaves out the one open", () => {
    const got = hikeOverviewFeatures(days, ['r', 'other'], 'other', { r: 'The Trek', other: 'Elsewhere' });
    const lines = got.features.filter((f) => f.geometry.type === 'LineString');
    expect(lines.map((f) => [f.properties.routeId, f.properties.name])).toEqual([['r', 'The Trek'], ['r', 'The Trek'], ['r', 'The Trek']]);
    expect(lines.map((f) => f.properties.basis)).toEqual(['mapped', 'approximate', 'mapped']);
    // One name per hike, at the point nearest halfway along all its days: a long name does not fit a winding line.
    const names = got.features.filter((f) => f.geometry.type === 'Point');
    expect(names.map((f) => [f.properties.name, f.geometry.coordinates])).toEqual([['The Trek', [19.02, -33.01]]]);
  });

  it('draws nothing for no hikes', () => expect(hikeOverviewFeatures(days, [], null, {}).features).toEqual([]));

  it('names every warning over whatever else is drawn there', () => {
    const name = dayLayers().find((l) => l.id === 'hike-warning-name')!;
    expect((name.layout as Record<string, unknown>)['text-allow-overlap']).toBe(true);
  });

  it('draws in a day colour on a white casing, named along the line, from the opening zoom', () => {
    const layers = overviewLayers();
    expect(layers.map((l) => l.id)).toEqual(['hike-all-casing', 'hike-all-line', 'hike-all-name']);
    expect(layers.every((l) => (l as { source: string }).source === HIKE_ALL_SOURCE && !('minzoom' in l))).toBe(true);
    expect(JSON.stringify(layers[1].paint)).toContain(OVERVIEW_COLOUR);
    expect(DAY_COLOURS).toContain(OVERVIEW_COLOUR);
    expect(JSON.stringify(layers[2].layout)).toContain('"name"');
    expect((layers[2].layout as Record<string, unknown>)['text-allow-overlap']).toBe(true);
  });
});
