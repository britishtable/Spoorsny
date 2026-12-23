import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { totalDistanceM, pointAtDistance, type Point3 } from '$lib/map/profile';
import { replaceAll } from '$lib/journal/store';
import type { RouteContent } from '$lib/data/types';
import { livePosition, setSource, stopLive } from '$lib/position/live';
import { webSource, type Fix } from '$lib/position/source';
import { get } from 'svelte/store';
import Page from './[id]/+page.svelte';
import { resetRouteLinesForTests } from '$lib/map/route-lines-data';
import { forecastKey } from '$lib/map/forecast';

// The route page's LocatorMap constructs a real maplibre-gl Map. Mock it the
// same way LocatorMap.test.ts does, so a 'scrub' source/layer and the calls
// the page's scrubDistanceM prop drives are observable without WebGL.
const calls: Array<{ name: string; args: unknown[] }> = [];

vi.mock('maplibre-gl', () => {
  class Map {
    constructor() {}
    addControl() {
      return this;
    }
    on(event: string, cb: () => void) {
      if (event === 'load') cb();
      return this;
    }
    addSource(...args: unknown[]) {
      calls.push({ name: 'addSource', args });
      return this;
    }
    addLayer(...args: unknown[]) {
      calls.push({ name: 'addLayer', args });
      return this;
    }
    setFilter(...args: unknown[]) {
      calls.push({ name: 'setFilter', args });
      return this;
    }
    hasImage() {
      return false;
    }
    addImage() {
      return this;
    }
    getSource(id: string) {
      return { setData: (data: unknown) => calls.push({ name: 'setData', args: [id, data] }) };
    }
    fitBounds() {
      return this;
    }
    remove() {}
  }
  class Marker {
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
  }
  class AttributionControl {}
  return {
    Map,
    Marker,
    AttributionControl,
    addProtocol: vi.fn(),
    removeProtocol: vi.fn(),
    setWorkerUrl: vi.fn()
  };
});

vi.mock('pmtiles', () => {
  class Protocol {
    tile = vi.fn();
  }
  return { Protocol };
});

const route: RouteContent = {
  id: 'tm-aw-blind-gully', title: 'Blind Gully', area: ['Table-Mountain', 'atlantic-west'],
  coords: null, coordsSource: null, coordsAccuracyM: null, coordsOsm: null,
  mentionedPaths: [],
  hasLine: false,
  grade: 'B', gradeSource: 'prose', graded: false, time: null, heightGain: null, isFullEntry: false, source: 'mountain-meanders', difficulty: null,
  sections: { Overview: 'A scramble.' }, description: 'A scramble.',
  related: [], attachments: [], photoCount: 2, sourceUrl: 'https://example.invalid',
  segments: [],
  lineStats: null
};

beforeEach(async () => {
  resetRouteLinesForTests();
  await replaceAll({ hikes: [], routeNotes: [] });
  calls.length = 0;
});

describe('route page', () => {
  it('credits OpenStreetMap, not the guide, for an OSM route, and shows its notes', () => {
    render(Page, { data: { route: { ...route, id: 'osm-6305522', title: 'Pipe Track', source: 'openstreetmap', sections: {},
      sourceUrl: 'https://www.openstreetmap.org/relation/6305522', trail: { osmRelation: 6305522, difficulty: 'Mountain hiking (SAC T2)', basis: 'osm', descentM: null, legs: [], sourceText: null,
      notes: [{ text: 'Starts at Kloof Nek.', sources: [{ title: 'A page', url: 'https://a.example/' }] }], links: [], lineFromOsm: false } } } });
    expect(screen.getByText('Starts at Kloof Nek.')).toBeTruthy();
    // The trail's facts (where the line comes from, how approximate it is) stay unfolded: they are
    // what a hiker at the trailhead must see. With no guide sections there is nothing to fold.
    expect(screen.getByText('Starts at Kloof Nek.').closest('details')).toBeNull();
    expect(document.querySelector('.guide details')).toBeNull();
    expect(screen.queryByText(/CC BY-SA 2.5 ZA/)).toBeNull();
    expect(screen.getByRole('link', { name: 'OpenStreetMap' }).getAttribute('href')).toBe('https://www.openstreetmap.org/relation/6305522');
  });

  it('keeps the guide credit on a guide route', () => {
    render(Page, { data: { route } });
    expect(screen.getByText(/CC BY-SA 2.5 ZA/)).toBeTruthy();
  });
  it('puts the chips, then Start hike, before the map and the folded write-up', () => {
    const located = { ...route, coords: { lat: -33.97, lon: 18.39, zoom: 16 } };
    const { container } = render(Page, { data: { route: located } });
    const start = screen.getByRole('button', { name: 'Start hike' });
    const chips = container.querySelector('ul.chips')!;
    const map = screen.getByTestId('locator-map');
    const prose = screen.getByText('A scramble.');
    expect(chips.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(start.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(start.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('folds the write-up, one closed fold per heading, on a wide screen too', async () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      render(Page, { data: { route: { ...route, sections: { Location: 'Park here.', Overview: 'A scramble.', '': 'A last word.' } } } });
      await new Promise((r) => setTimeout(r, 0));
      const folds = [['Park here.', 'Location'], ['A scramble.', 'Overview'], ['A last word.', 'About']].map(([text, heading]) => {
        const fold = screen.getByText(text).closest('details')!;
        expect(fold.open).toBe(false);
        expect(fold.querySelector('summary h3')?.textContent).toBe(heading);
        return fold;
      });
      expect(new Set(folds).size).toBe(3);
    } finally {
      window.matchMedia = was;
    }
  });

  it("keeps the guide's grade sentence in sight, and its long time and height gain in a fold", () => {
    const long = { ...route, grade: '2 ** Little exposure', gradeSource: 'label' as const, time: '4 hrs up , 2 down depending on route', heightGain: '700 m' };
    const { container } = render(Page, { data: { route: long } });
    expect(screen.getByText('Little exposure').closest('details')).toBeNull();
    expect(container.querySelector('ul.chips')!.textContent!.replace(/\s+/g, ' ')).toContain('Time 4 hrs up , 2 down');
    const full = screen.getByText('Time: 4 hrs up , 2 down depending on route').closest('details')!;
    expect(full.open).toBe(false);
    expect(screen.queryByText('Height gain: 700 m')).toBeNull();
  });
  it("does not show the guide's photo count, a note for the team, to hikers", () => {
    render(Page, { data: { route } }); // photoCount: 2
    expect(screen.queryByText(/photos on the source page/)).toBeNull();
  });
  it('credits a page split into two routes as adapted, naming the page it came from', () => {
    render(Page, { data: { route: { ...route, adaptedFrom: 'Nursery Ravine and Skeleton Gorge' } } });
    const src = screen.getByText(/CC BY-SA 2.5 ZA/);
    expect(src.textContent).toMatch(/adapted from the page "Nursery Ravine and Skeleton Gorge", edited to describe one route/);
  });

  it('says nothing of a photo count a split page shares between its routes', () => {
    render(Page, { data: { route: { ...route, adaptedFrom: 'Nursery Ravine and Skeleton Gorge' } } });
    expect(screen.queryByText(/photos on the source page/)).toBeNull();
  });

  it('shows the title, prose-grade caveat, and unmapped note', () => {
    render(Page, { data: { route } });
    expect(screen.getByRole('heading', { name: 'Blind Gully' })).toBeTruthy();
    expect(screen.getByText('Location not recorded.')).toBeTruthy();
    expect(screen.getByText('B~')).toBeTruthy();
  });

  it('shows a locator map for a located route', () => {
    const located = { ...route, coords: { lat: -33.97, lon: 18.39, zoom: 16 } };
    render(Page, { data: { route: located } });
    expect(screen.getByTestId('locator-map')).toBeTruthy();
  });

  it('states the coordinates as text, not only as a map', () => {
    // A map conveys position only to sighted users on WebGL-capable devices;
    // the text keeps that information available to everyone.
    const located = { ...route, coords: { lat: -33.97, lon: 18.39, zoom: 16 } };
    render(Page, { data: { route: located } });
    expect(screen.getByText('-33.9700, 18.3900')).toBeTruthy();
  });

  it('shows no locator map when the route has no coordinates', () => {
    render(Page, { data: { route } }); // route fixture has coords: null
    expect(screen.queryByTestId('locator-map')).toBeNull();
    expect(screen.getByText('Location not recorded.')).toBeTruthy();
  });

  it('states how a located route was positioned, not merely where', () => {
    const located = {
      ...route,
      coords: { lat: -33.97, lon: 18.39, zoom: 16 },
      coordsSource: 'crawl' as const
    };
    render(Page, { data: { route: located } });
    expect(screen.getByText('Location from the Mountain Meanders page.')).toBeTruthy();
  });

  it('qualifies an approximate position rather than presenting it as a point', () => {
    // The route page and the map preview say this in the same words, because
    // they render the same component.
    const approx = {
      ...route,
      coords: { lat: -33.97, lon: 18.39, zoom: 11 },
      coordsSource: 'area-approx' as const,
      coordsAccuracyM: 3911
    };
    render(Page, { data: { route: approx } });
    expect(
      screen.getByText(
        'Approximate — somewhere within about 3.9 km of this point, averaged from other routes in this area.'
      )
    ).toBeTruthy();
    // ...and the coordinates are not restated to 11-metre precision beneath it.
    expect(screen.queryByText('-33.9700, 18.3900')).toBeNull();
  });
});

describe('route page elevation profile', () => {
  const MAIN_ID = `${route.id}/main/main`;
  const located = {
    ...route,
    hasLine: true,
    coords: { lat: -33.95, lon: 18.4, zoom: 15 },
    segments: [{ segmentId: MAIN_ID, role: 'main' as const, name: null, note: null }]
  };

  const mainCoords: Point3[] = [
    [18.4, -33.95, 100],
    [18.5, -33.95, 300]
  ];

  function stubLineFetch(coords: number[][]) {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { routeId: located.id, segmentId: MAIN_ID, role: 'main' },
            geometry: { type: 'LineString', coordinates: coords }
          }
        ]
      })
    }));
  }

  it('plots the elevation profile from the route line it fetches', async () => {
    stubLineFetch(mainCoords);
    render(Page, { data: { route: located } });
    await vi.waitFor(() => expect(screen.getByTestId('profile-line')).toBeTruthy());
    const expectedKm = (totalDistanceM(mainCoords) / 1000).toFixed(1);
    // Both the profile's figcaption and the plan's total show this figure
    // when the plan is just the one main segment, so allow either.
    expect(screen.getAllByText(new RegExp(`${expectedKm} km`)).length).toBeGreaterThan(0);
    vi.unstubAllGlobals();
  });

  it('carries the scrub position from the profile down to the locator map', async () => {
    stubLineFetch(mainCoords);
    render(Page, { data: { route: located } });
    const slider = await screen.findByRole('slider');
    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'addSource' && c.args[0] === 'scrub')).toBe(true)
    );
    calls.length = 0;

    await fireEvent.keyDown(slider, { key: 'ArrowRight' });

    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'setData' && c.args[0] === 'scrub')).toBe(true)
    );
    const setData = calls.find((c) => c.name === 'setData' && c.args[0] === 'scrub');
    const feature = setData!.args[1] as { geometry: { coordinates: [number, number] } };
    // One fortieth of the total, per RouteProfile's own step size -- the same
    // distance the marker moves to, wherever pointAtDistance projects it.
    const total = totalDistanceM(mainCoords);
    const expected = pointAtDistance(mainCoords, total / 40);
    expect(feature.geometry.coordinates[0]).toBeCloseTo(expected[0], 5);
    expect(feature.geometry.coordinates[1]).toBeCloseTo(expected[1], 5);
    vi.unstubAllGlobals();
  });
});

const ID = 'tm-aw-blind-gully';
const P = (lon: number, h: number) => [lon, -33.96, h];

const SEGMENT_META = [
  { segmentId: `${ID}/approach/via-kasteelspoort`, role: 'approach' as const,
    name: 'via Kasteelspoort', note: null },
  { segmentId: `${ID}/approach/via-diagonal`, role: 'approach' as const,
    name: 'via Diagonal', note: null },
  { segmentId: `${ID}/main/main`, role: 'main' as const, name: 'Blind Gully', note: null }
];

const GEOJSON = {
  features: [
    { geometry: { coordinates: [P(18.40, 50), P(18.41, 300)] },
      properties: { routeId: ID, segmentId: SEGMENT_META[0].segmentId, role: 'approach' } },
    { geometry: { coordinates: [P(18.39, 60), P(18.41, 300)] },
      properties: { routeId: ID, segmentId: SEGMENT_META[1].segmentId, role: 'approach' } },
    { geometry: { coordinates: [P(18.41, 300), P(18.43, 500)] },
      properties: { routeId: ID, segmentId: SEGMENT_META[2].segmentId, role: 'main' } }
  ]
};

const drawn = { ...route, hasLine: true, segments: SEGMENT_META };

/** Let the page's fetch of route-lines.geojson resolve, then settle Svelte. */
async function settle() {
  await vi.waitFor(() => expect(screen.getByLabelText('Approach')).toBeTruthy());
}

describe('the route page plan', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => GEOJSON })));
    window.history.replaceState({}, '', `/route/${ID}`);
  });

  it('defaults to the first approach that meets the main', async () => {
    render(Page, { data: { route: drawn } });
    await settle();
    const select = screen.getByLabelText('Approach') as HTMLSelectElement;
    expect(select.value).toBe(SEGMENT_META[0].segmentId);
  });

  it('reads its opening choice out of the URL, so a shared plan arrives intact', async () => {
    window.history.replaceState({}, '', `/route/${ID}?a=${encodeURIComponent(SEGMENT_META[1].segmentId)}`);
    render(Page, { data: { route: drawn } });
    await settle();
    const select = screen.getByLabelText('Approach') as HTMLSelectElement;
    expect(select.value).toBe(SEGMENT_META[1].segmentId);
  });

  it('writes the choice back to the URL when the reader changes it', async () => {
    render(Page, { data: { route: drawn } });
    await settle();
    await fireEvent.change(screen.getByLabelText('Approach'), {
      target: { value: SEGMENT_META[1].segmentId }
    });
    expect(decodeURIComponent(window.location.search)).toContain(SEGMENT_META[1].segmentId);
  });

  it('totals the whole plan, not the main alone', async () => {
    render(Page, { data: { route: drawn } });
    await settle();
    // Approach climbs 250 m, main climbs 200 m. The main alone would say 200.
    expect(screen.getByText(/↑ 450 m/)).toBeTruthy();
    // The chips say the same plan's figures as the plan's own header, and follow its picks.
    expect(screen.getByText('≈ 450 m')).toBeTruthy();
  });

  it("keeps the guide's own height gain beside the computed one", async () => {
    const heightGain = '560m : from Rontree parking 170m to 730m approx';
    const { container } = render(Page, { data: { route: { ...drawn, heightGain, lineStats: { distanceM: 2400, ascentM: 450 } } } });
    await settle();
    expect(container.querySelector('ul.chips')!.textContent!.replace(/\s+/g, ' ')).toContain('Climb 560m');
    expect(screen.getByText(/↑ 450 m/)).toBeTruthy();
    expect(screen.getByText(`Height gain: ${heightGain}`).closest('details')).toBeTruthy();
  });

  it('shows no plan for a route with nothing drawn', () => {
    render(Page, { data: { route } }); // hasLine: false, segments: []
    expect(screen.queryByLabelText('Approach')).toBeNull();
  });
});

// A second, distinct drawn route -- SvelteKit reuses the page component
// across a `[id]` navigation (e.g. a Related link), so these tests render
// route A, then rerender with route B under the SAME component instance to
// reproduce that reuse rather than a fresh mount.
const ID2 = 'tm-aw-second-gully';
const P2 = (lon: number, h: number) => [lon, -33.9, h];
// Two approaches, like route A: a single-option role renders as plain text
// with no aria-label, so getByLabelText('Approach') needs a real choice here
// to find anything at all.
const SEGMENT_META_2 = [
  { segmentId: `${ID2}/approach/via-x`, role: 'approach' as const, name: 'via X', note: null },
  { segmentId: `${ID2}/approach/via-y`, role: 'approach' as const, name: 'via Y', note: null },
  { segmentId: `${ID2}/main/main`, role: 'main' as const, name: 'Second Gully', note: null }
];
const GEOJSON2 = {
  features: [
    { geometry: { coordinates: [P2(18.5, 40), P2(18.51, 200)] },
      properties: { routeId: ID2, segmentId: SEGMENT_META_2[0].segmentId, role: 'approach' } },
    { geometry: { coordinates: [P2(18.49, 45), P2(18.51, 200)] },
      properties: { routeId: ID2, segmentId: SEGMENT_META_2[1].segmentId, role: 'approach' } },
    { geometry: { coordinates: [P2(18.51, 200), P2(18.53, 300)] },
      properties: { routeId: ID2, segmentId: SEGMENT_META_2[2].segmentId, role: 'main' } }
  ]
};
const drawn2 = { ...route, id: ID2, hasLine: true, segments: SEGMENT_META_2 };
const COMBINED_GEOJSON = { features: [...GEOJSON.features, ...GEOJSON2.features] };

describe('the route page across a route-to-route navigation (M4, M5)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => COMBINED_GEOJSON })));
  });

  it('re-reads the URL on a route id change, so a reversed choice on route A does not leak into route B', async () => {
    window.history.replaceState({}, '', `/route/${ID}?rev=1`);
    const { rerender } = render(Page, { data: { route: drawn } });
    // Reversed: the approach role is labelled "Finish", not "Approach" -- so
    // `settle()` (which waits for "Approach") would never resolve here.
    await vi.waitFor(() => expect(screen.getByLabelText('Finish')).toBeTruthy());

    window.history.replaceState({}, '', `/route/${ID2}`);
    await rerender({ data: { route: drawn2 } });
    await vi.waitFor(() => expect(screen.getByLabelText('Approach')).toBeTruthy());
    expect(screen.queryByLabelText('Finish')).toBeNull();
  });

  it('clears the previous route’s segments immediately on a route id change, rather than showing them until the new fetch lands', async () => {
    window.history.replaceState({}, '', `/route/${ID}`);
    const { rerender } = render(Page, { data: { route: drawn } });
    await settle();
    expect(screen.getByLabelText('Approach')).toBeTruthy();

    // A route with nothing drawn: if route A's segments survived the
    // navigation, the plan picker (and its "Approach" control) would still
    // be visible even though this route has no line.
    window.history.replaceState({}, '', `/route/${ID2}`);
    await rerender({ data: { route } });
    await vi.waitFor(() => expect(screen.queryByLabelText('Approach')).toBeNull());
  });
});

describe('route page live position', () => {
  let onFix: (f: Fix) => void;
  let watching = 0;
  const located = { ...route, coords: { lat: -33.97, lon: 18.39, zoom: 16 } };
  const fix = (lat: number, accuracy = 10): Fix => ({ lon: 18.39, lat, accuracy, at: Date.now() });

  beforeEach(() => {
    watching = 0;
    setSource({
      watch(f) {
        onFix = f;
        watching++;
        return () => { watching--; };
      }
    });
  });
  afterEach(() => { stopLive(); setSource(webSource); });

  it('shows no control on a route with no map position', () => {
    render(Page, { data: { route } });
    expect(screen.queryByRole('button', { name: 'Show where I am' })).toBeNull();
  });

  it('a route with no drawn line gives the distance to its pin, and the map gets the dot', async () => {
    render(Page, { data: { route: located } });
    await fireEvent.click(screen.getByRole('button', { name: 'Show where I am' }));
    expect(watching).toBe(1);
    onFix(fix(-33.979)); // 0.009 degrees of latitude: 1.0 km
    expect((await screen.findByText(/to the route pin/)).textContent).toBe('1.0 km to the route pin, as the crow flies');
    const dot = calls.filter((c) => c.name === 'setData' && c.args[0] === 'position').at(-1)!.args[1] as { features: unknown[] };
    expect(dot.features).toHaveLength(1);
    await fireEvent.click(screen.getByRole('button', { name: 'Stop showing where I am' }));
    expect(watching).toBe(0);
  });

  it('the page button also stops a live position Start hike turned on', async () => {
    render(Page, { data: { route: located } });
    await fireEvent.click(screen.getByRole('button', { name: 'Start hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Stop showing where I am' }));
    expect(watching).toBe(0);
  });

  it('leaving the page stops the watch', async () => {
    const { unmount } = render(Page, { data: { route: located } });
    await fireEvent.click(screen.getByRole('button', { name: 'Show where I am' }));
    unmount();
    expect(watching).toBe(0);
    expect(get(livePosition).on).toBe(false);
  });

  it('moving to another route stops the watch; a refreshed load of the same route does not', async () => {
    const { rerender } = render(Page, { data: { route: located } });
    await fireEvent.click(screen.getByRole('button', { name: 'Show where I am' }));
    await rerender({ data: { route: { ...located } } });
    expect(watching).toBe(1);
    await rerender({ data: { route: { ...located, id: 'other' } } });
    expect(watching).toBe(0);
  });
});

describe('route page: before you go', () => {
  const located = { ...route, hasLine: true, coords: { lat: -33.96, lon: 18.4, zoom: 15 }, segments: SEGMENT_META, trailheads: ['neck'] };
  const neck = { id: 'neck', name: 'Kloof Nek', lon: 18.4, lat: -33.95, parking: 'On the road', routes: [ID],
    sources: [{ title: 'A page', url: 'https://a.example/' }], checked: '2026-12-22' };
  const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/api/')) throw new Error('no signal');
      const json = String(url).includes('trailheads-cape-town') ? { trailheads: [neck] } : String(url).includes('trailheads-') ? { trailheads: [] } : GEOJSON;
      return { ok: true, json: async () => json };
    }));
    window.history.replaceState({}, '', `/route/${ID}`);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('stands after Start hike and before the map, the conditions first, then the trailhead folded by name', async () => {
    render(Page, { data: { route: located } });
    const fold = (await screen.findByText('Kloof Nek')).closest('details')!;
    const none = await screen.findByText('No forecast saved yet.');
    const head = screen.getByRole('heading', { name: 'Before you go' });
    expect(fold.open).toBe(false);
    expect(fold.textContent).toContain('Navigate here');
    expect(follows(screen.getByRole('button', { name: 'Start hike' }), head)).toBe(true);
    expect(follows(head, none)).toBe(true);
    expect(follows(none, fold)).toBe(true);
    expect(follows(fold, screen.getByTestId('locator-map'))).toBe(true);
  });

  it("asks for the forecast at the line's highest point", async () => {
    // The fixture's own day, so its words are checked whatever day this runs.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-22T08:00:00Z'));
    const hours = [{ time: '2026-12-22T08:00:00Z', tempC: 20, windKmh: 10, windFromDeg: 0 }];
    const key = forecastKey(-33.96, 18.43, 500);
    localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify({ key, fetchedAt: Date.now(), altitudeM: 500, hours, days: [] }));
    render(Page, { data: { route: located } });
    expect(await screen.findByRole('link', { name: 'Weather data: MET Norway' })).toBeTruthy();
    expect(document.body.textContent!.replace(/\s+/g, ' ')).toContain('Today: Good walking weather.');
  });

  it('says nothing where there is no line and no trailhead', () => {
    render(Page, { data: { route } });
    expect(screen.queryByRole('heading', { name: 'Before you go' })).toBeNull();
  });
});
