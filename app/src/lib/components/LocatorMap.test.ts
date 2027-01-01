import { render, fireEvent, screen } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// LocatorMap constructs a real maplibre-gl Map in onMount. Rather than rely on
// jsdom's absent WebGL2 context (which the component already tolerates for
// Marker/remove(), per its own comments), mock maplibre-gl/pmtiles so this
// test can assert directly on the options the Map constructor received --
// specifically the zoom clamp under test.
const constructed: Array<{ zoom: number }> = [];
/** Calls the component makes on the map after construction. */
const calls: Array<{ name: string; args: unknown[] }> = [];
/** What queryRenderedFeatures answers: the report pins under a tap. */
const rendered: { features: Array<{ properties: Record<string, unknown> }> } = { features: [] };

/** Where the map says a point is on screen, in px; the live-position tests give the map a size. */
const projected: { at: (p: [number, number]) => { x: number; y: number } } = { at: () => ({ x: 0, y: 0 }) };

vi.mock('maplibre-gl', () => {
  class Map {
    constructor(options: { zoom: number }) {
      constructed.push({ zoom: options.zoom });
    }
    addControl() {
      return this;
    }
    // The uncertainty circle is added on 'load'; fire it synchronously so the
    // test sees the layers the component would really have added.
    on(event: string, cb: () => void) {
      calls.push({ name: 'on', args: [event] });
      if (event === 'load') cb();
      return this;
    }
    // The scrub source is the component's own, so it is there only once added; the style's are always there.
    added = new Set<unknown>();
    addSource(...args: unknown[]) {
      calls.push({ name: 'addSource', args });
      this.added.add(args[0]);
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
    hasImage(...args: unknown[]) {
      calls.push({ name: 'hasImage', args });
      return false;
    }
    addImage(...args: unknown[]) {
      calls.push({ name: 'addImage', args });
      return this;
    }
    getSource(id: string) {
      calls.push({ name: 'getSource', args: [id] });
      if (id === 'scrub' && !this.added.has(id)) return undefined;
      return { setData: (data: unknown) => calls.push({ name: 'setData', args: [id, data] }) };
    }
    fitBounds(...args: unknown[]) {
      calls.push({ name: 'fitBounds', args });
      return this;
    }
    queryRenderedFeatures(...args: unknown[]) {
      calls.push({ name: 'queryRenderedFeatures', args });
      return rendered.features;
    }
    project(p: [number, number]) {
      return projected.at(p);
    }
    unproject([x, y]: [number, number]) {
      return { lng: 18 + x / 1000, lat: -34 - y / 1000 };
    }
    remove() {}
  }
  class Marker {
    constructor(opts?: { element?: HTMLElement; color?: string }) {
      calls.push({ name: 'markerNew', args: [opts] });
      if (opts?.element) document.querySelector('[data-testid="locator-map"]')?.append(opts.element);
    }
    setLngLat(p: unknown) {
      calls.push({ name: 'markerAt', args: [p] });
      return this;
    }
    addTo() {
      return this;
    }
    remove() {
      calls.push({ name: 'markerRemove', args: [] });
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

import LocatorMap from './LocatorMap.svelte';
import { pointAtDistance } from '$lib/map/profile';
import { clearSelection, setPlanSegments } from '$lib/map/selection';
import { removeProtocol } from 'maplibre-gl';

beforeEach(() => {
  calls.length = 0;
  constructed.length = 0;
  rendered.features = [];
  clearSelection();
});

describe('LocatorMap zoom clamp', () => {
  it('clamps a low coords.zoom up to 13, the paths layer minzoom floor', () => {
    // Two real routes carry coords.zoom: 11 -- below paths' minzoom of 12 --
    // which rendered a route page with pin but no trail before this fix.
    render(LocatorMap, {  coords: { lat: -33.9, lon: 18.4, zoom: 11 }, title: 'Test Route', routeId: 'a--b--c' });
    expect(constructed).toHaveLength(1);
    expect(constructed[0].zoom).toBe(13);
  });

  it('leaves a coords.zoom already at or above 13 unchanged', () => {
    render(LocatorMap, {  coords: { lat: -33.9, lon: 18.4, zoom: 15 }, title: 'Test Route', routeId: 'a--b--c' });
    expect(constructed).toHaveLength(1);
    expect(constructed[0].zoom).toBe(15);
  });

  it('clamps a coords.zoom of exactly 12 (paths minzoom itself) up to 13', () => {
    render(LocatorMap, {  coords: { lat: -33.9, lon: 18.4, zoom: 12 }, title: 'Test Route', routeId: 'a--b--c' });
    expect(constructed[0].zoom).toBe(13);
  });
});

describe('LocatorMap for an approximate position', () => {
  const coords = { lat: -33.9, lon: 18.4, zoom: 11 };

  it('frames the uncertainty circle instead of zooming to the clamped zoom', () => {
    // A locator map centred at z13 on a position known to +/-3.9 km asserts a
    // precision the coordinate does not have -- the pin would sit in the middle
    // of a view narrower than the error. Frame the circle, and the reader sees
    // the actual claim: somewhere in here.
    render(LocatorMap, {  coords, title: 'Test Route', accuracyM: 3911, routeId: 'a--b--c' });
    const fit = calls.find((c) => c.name === 'fitBounds');
    expect(fit).toBeTruthy();
    const [[[west, south], [east, north]]] = fit!.args as [[[number, number], [number, number]]];
    expect(west).toBeLessThan(coords.lon);
    expect(east).toBeGreaterThan(coords.lon);
    expect(south).toBeLessThan(coords.lat);
    expect(north).toBeGreaterThan(coords.lat);
  });

  it('draws the same uncertainty circle the main map does', () => {
    render(LocatorMap, {  coords, title: 'Test Route', accuracyM: 3911, routeId: 'a--b--c' });
    const layer = calls.find((c) => c.name === 'addLayer' && (c.args[0] as { id: string }).id === 'uncertainty');
    expect(layer).toBeTruthy();
    expect(JSON.stringify(layer!.args)).toContain('coordsAccuracyM');
  });

  it('reports the position to a precision the coordinate actually has', () => {
    // Four decimal places is ~11 m. Printing that for a coordinate good to
    // 3.9 km is the most precise-looking claim on the page.
    const { container } = render(LocatorMap, {  coords, title: 'Test Route', accuracyM: 3911, routeId: 'a--b--c' });
    const caption = container.querySelector('figcaption')!.textContent ?? '';
    expect(caption).not.toContain('-33.9000');
    expect(caption).toContain('3.9 km');
  });

  it('leaves a surveyed position at full precision and adds no circle', () => {
    const { container } = render(LocatorMap, {  coords: { ...coords, zoom: 15 }, title: 'Test Route', routeId: 'a--b--c' });
    expect(container.querySelector('figcaption')!.textContent).toContain('-33.9000');
    expect(calls.find((c) => c.name === 'addLayer' && (c.args[0] as { id: string }).id === 'uncertainty')).toBeUndefined();
    expect(calls.find((c) => c.name === 'fitBounds')).toBeUndefined();
  });
});

describe('LocatorMap route line', () => {
  const coords = { lat: -33.95, lon: 18.4, zoom: 15 };

  it('filters all three line layers, the route on two and nothing on the active one', async () => {
    // Filtering the line but not its casing leaves a pale halo round nothing,
    // so they move together or not at all.
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({ type: 'FeatureCollection', features: [] })
    }));
    render(LocatorMap, { coords, title: 'Kasteelspoort', routeId: 'a--b--c', hasLine: true });
    await vi.waitFor(() => expect(calls.some((c) => c.name === 'setFilter')).toBe(true));
    const filtered = calls.filter((c) => c.name === 'setFilter');
    expect(filtered.map((c) => c.args[0])).toEqual([
      'route-line-arrows',
      'route-line-casing',
      'route-line',
      'route-line-active'
    ]);
    for (const call of filtered.slice(0, 3)) {
      expect(call.args[1]).toEqual(['in', ['get', 'routeId'], ['literal', ['a--b--c']]]);
    }
    // The active layer starts empty here: nothing has published a plan to the
    // shared selection store yet (see the next test for what happens once
    // something does).
    expect(filtered[3].args[1]).toEqual(['in', ['get', 'segmentId'], ['literal', []]]);
    vi.unstubAllGlobals();
  });

  it('lights the chosen plan once planSegmentIds is published, e.g. by the route page', async () => {
    // This is the assertion the e2e alternatives test in e2e/map.spec.ts makes
    // (I3): that a non-empty $selection.planSegmentIds produces a non-empty
    // route-line-active filter. The e2e itself still skips on every real
    // route today (all 7 are single mains, so planSegmentIds is never empty
    // AND partial at once) -- this test exercises the same code path directly,
    // with a fixture plan, so the assertion is verified by construction rather
    // than by hoping a future two-approach route exercises it honestly.
    setPlanSegments(['a--b--c/main/main']);
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({ type: 'FeatureCollection', features: [] })
    }));
    render(LocatorMap, { coords, title: 'Kasteelspoort', routeId: 'a--b--c', hasLine: true });
    await vi.waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.name === 'setFilter' &&
            c.args[0] === 'route-line-active' &&
            JSON.stringify(c.args[1]) ===
              JSON.stringify(['in', ['get', 'segmentId'], ['literal', ['a--b--c/main/main']]])
        )
      ).toBe(true)
    );
    vi.unstubAllGlobals();
  });

  it('does not fetch route lines for a route that has none', () => {
    // 160 of 184 routes have no line. Fetching the file on every one of their
    // pages would spend a request to draw nothing.
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    render(LocatorMap, { coords, title: 'X', routeId: 'a--b--c' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.name === 'setFilter')).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe('LocatorMap scrub marker', () => {
  const coords = { lat: -33.95, lon: 18.4, zoom: 15 };
  // Three points, real spacing, so pointAtDistance has something to interpolate.
  const lineCoords: [number, number, number][] = [
    [18.4, -33.95, 100],
    [18.41, -33.95, 150],
    [18.42, -33.95, 200]
  ];

  function stubLineFetch() {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { routeId: 'a--b--c' },
            geometry: { type: 'LineString', coordinates: lineCoords }
          }
        ]
      })
    }));
  }

  it('adds the scrub source and layer once the line has loaded', async () => {
    stubLineFetch();
    render(LocatorMap, { coords, title: 'X', routeId: 'a--b--c', hasLine: true });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'addSource' && c.args[0] === 'scrub')).toBe(true)
    );
    const layer = calls.find(
      (c) => c.name === 'addLayer' && (c.args[0] as { id: string }).id === 'scrub'
    );
    expect(layer).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('moves the marker to the point the scrub distance projects onto', async () => {
    stubLineFetch();
    const { rerender } = render(LocatorMap, {
      coords,
      title: 'X',
      routeId: 'a--b--c',
      hasLine: true,
      scrubDistanceM: null,
      lineCoords
    });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'addSource' && c.args[0] === 'scrub')).toBe(true)
    );
    calls.length = 0; // isolate the setData the prop change below causes

    await rerender({
      coords,
      title: 'X',
      routeId: 'a--b--c',
      hasLine: true,
      scrubDistanceM: 1000,
      lineCoords
    });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'setData' && c.args[0] === 'scrub')).toBe(true)
    );
    const setData = calls.find((c) => c.name === 'setData' && c.args[0] === 'scrub');
    expect(setData!.args[1]).toEqual({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: pointAtDistance(lineCoords, 1000) },
      properties: {}
    });
    vi.unstubAllGlobals();
  });

  it('draws a scrub made before the map had loaded, once it has', async () => {
    // The profile can be under the pointer before the route lines have arrived and the scrub source
    // exists; the marker is drawn when it does, not only at the pointer's next move.
    stubLineFetch();
    render(LocatorMap, { coords, title: 'X', routeId: 'a--b--c', hasLine: true, scrubDistanceM: 1000, lineCoords });
    await vi.waitFor(() =>
      expect(calls.find((c) => c.name === 'setData' && c.args[0] === 'scrub')?.args[1]).toEqual({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: pointAtDistance(lineCoords, 1000) },
        properties: {}
      })
    );
    vi.unstubAllGlobals();
  });

  it('frames and rides the line the caller passes, not the first feature in the fetched file', async () => {
    // Two features in the fetched file, in an order that would mislead a
    // component still picking its own segment by `.find()`: the FIRST one
    // here is deliberately NOT the `lineCoords` the caller (the route page)
    // resolved as the chosen plan.
    const fileFirst: [number, number, number][] = [
      [18.0, -34.0, 50],
      [18.9, -34.9, 60]
    ];
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { routeId: 'a--b--c' },
            geometry: { type: 'LineString', coordinates: fileFirst }
          },
          {
            type: 'Feature',
            properties: { routeId: 'a--b--c' },
            geometry: { type: 'LineString', coordinates: lineCoords }
          }
        ]
      })
    }));
    const { rerender } = render(LocatorMap, {
      coords,
      title: 'X',
      routeId: 'a--b--c',
      hasLine: true,
      scrubDistanceM: null,
      lineCoords
    });

    await vi.waitFor(() => expect(calls.some((c) => c.name === 'fitBounds')).toBe(true));
    const fit = calls.find((c) => c.name === 'fitBounds')!;
    const [[[west, south], [east, north]]] = fit.args as [[[number, number], [number, number]]];
    const lons = lineCoords.map((p) => p[0]);
    const lats = lineCoords.map((p) => p[1]);
    expect(west).toBeCloseTo(Math.min(...lons), 6);
    expect(east).toBeCloseTo(Math.max(...lons), 6);
    expect(south).toBeCloseTo(Math.min(...lats), 6);
    expect(north).toBeCloseTo(Math.max(...lats), 6);

    calls.length = 0; // isolate the setData the rerender below causes
    await rerender({
      coords,
      title: 'X',
      routeId: 'a--b--c',
      hasLine: true,
      scrubDistanceM: 1000,
      lineCoords
    });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'setData' && c.args[0] === 'scrub')).toBe(true)
    );
    const setData = calls.find((c) => c.name === 'setData' && c.args[0] === 'scrub');
    expect(setData!.args[1]).toEqual({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: pointAtDistance(lineCoords, 1000) },
      properties: {}
    });
    vi.unstubAllGlobals();
  });

  it('clears the marker to an empty FeatureCollection when the scrub ends', async () => {
    stubLineFetch();
    const { rerender } = render(LocatorMap, {
      coords,
      title: 'X',
      routeId: 'a--b--c',
      hasLine: true,
      scrubDistanceM: 1000,
      lineCoords
    });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'addSource' && c.args[0] === 'scrub')).toBe(true)
    );
    calls.length = 0;

    await rerender({
      coords,
      title: 'X',
      routeId: 'a--b--c',
      hasLine: true,
      scrubDistanceM: null,
      lineCoords
    });
    await vi.waitFor(() =>
      expect(calls.some((c) => c.name === 'setData' && c.args[0] === 'scrub')).toBe(true)
    );
    const setData = calls.find((c) => c.name === 'setData' && c.args[0] === 'scrub');
    expect(setData!.args[1]).toEqual({ type: 'FeatureCollection', features: [] });
    vi.unstubAllGlobals();
  });

  it('does not crash setting a scrub distance before the line (and its source) has loaded', () => {
    // No fetch stub: the route has no line, so lineCoords stays empty and the
    // effect's own guard bails before ever asking the map for a 'scrub'
    // source that was never added.
    expect(() =>
      render(LocatorMap, { coords, title: 'X', routeId: 'a--b--c', scrubDistanceM: 500 })
    ).not.toThrow();
  });
});

describe('LocatorMap pick mode', () => {
  const coords = { lat: -33.9, lon: 18.4, zoom: 13 };

  it('a tap calls onpick with [lon, lat]; the spot prop alone marks it', async () => {
    const onpick = vi.fn();
    const { rerender } = render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', onpick });
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 100, clientY: 50 });
    expect(onpick).toHaveBeenCalledTimes(1);
    expect(onpick.mock.calls[0][0]).toEqual([18.1, -34.05]);
    // The tap itself leaves no marker: the caller may refuse it (outside the covered area).
    expect(calls.filter((c) => c.name === 'markerAt')).toHaveLength(1);
    await rerender({ coords, title: 'T', routeId: 'a--b--c', onpick, spot: [18.1, -34.05] });
    expect(calls.filter((c) => c.name === 'markerAt').map((c) => c.args[0])).toEqual([[18.4, -33.9], [18.1, -34.05]]);
  });

  it('a refused tap (spot stays null) leaves no stray marker', async () => {
    const onpick = vi.fn();
    render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', onpick, spot: null });
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 900, clientY: 900 });
    expect(onpick).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.name === 'markerAt')).toHaveLength(1); // the route pin only
  });

  it('clearing the spot removes its marker', async () => {
    const { rerender } = render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', spot: [18.41, -33.95] });
    const before = calls.filter((c) => c.name === 'markerRemove').length;
    await rerender({ coords, title: 'T', routeId: 'a--b--c', spot: null });
    expect(calls.filter((c) => c.name === 'markerRemove').length).toBeGreaterThan(before);
  });

  it('without onpick a tap does nothing', async () => {
    render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c' });
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 100, clientY: 50 });
    expect(calls.filter((c) => c.name === 'markerAt')).toHaveLength(1);
  });

  it('keeps the chosen spot marked via the spot prop', () => {
    render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', spot: [18.41, -33.95] });
    expect(calls.filter((c) => c.name === 'markerAt').map((c) => c.args[0])).toContainEqual([18.41, -33.95]);
  });

  it('ignores a tap that lands on a map control', async () => {
    const onpick = vi.fn();
    render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', onpick });
    const ctrl = document.createElement('button');
    ctrl.className = 'maplibregl-ctrl';
    screen.getByTestId('locator-map').appendChild(ctrl);
    await fireEvent.click(ctrl);
    expect(onpick).not.toHaveBeenCalled();
  });
});

describe('LocatorMap report pins', () => {
  const coords = { lat: -33.9, lon: 18.4, zoom: 13 };
  const report = (id: string, category: string, position: { lon: number; lat: number } | null) => ({
    id, category, note: '', observedAt: '2026-11-23T07:00:00Z', lastConfirmedAt: null, expiresAt: null,
    clearedAt: null, position, displayName: 'B', unverified: false
  }) as import('$lib/reports/types').PublicReport;

  it('reports prop adds a circle layer with one feature per active report', async () => {
    const reports = [
      report('a', 'OBSTRUCTION', { lon: 18.41, lat: -33.95 }),
      report('b', 'WATER', { lon: 18.42, lat: -33.96 }),
      report('c', 'FIRE', null) // describes the whole route: no pin
    ];
    render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', reports });
    await vi.waitFor(() => expect(calls.some((c) => c.name === 'setData' && c.args[0] === 'reports')).toBe(true));
    const layer = calls.find((c) => c.name === 'addLayer' && (c.args[0] as { id: string }).id === 'reports');
    expect(layer).toBeTruthy();
    expect((layer!.args[0] as { type: string }).type).toBe('circle');
    expect(calls.some((c) => c.name === 'addSource' && c.args[0] === 'reports')).toBe(true);
    const data = calls.filter((c) => c.name === 'setData' && c.args[0] === 'reports').at(-1)!.args[1] as {
      features: Array<{ geometry: { coordinates: number[] }; properties: { id: string; colour: string } }>;
    };
    expect(data.features.map((f) => f.properties.id)).toEqual(['a', 'b']);
    expect(data.features[0].geometry.coordinates).toEqual([18.41, -33.95]);
    // One colour per category group: a blockage and a water source are told apart.
    expect(data.features[0].properties.colour).not.toBe(data.features[1].properties.colour);
  });

  it('the pins update when the reports change', async () => {
    const { rerender } = render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', reports: [report('a', 'WATER', { lon: 18.41, lat: -33.95 })] });
    await rerender({ coords, title: 'T', routeId: 'a--b--c', reports: [] });
    const last = calls.filter((c) => c.name === 'setData' && c.args[0] === 'reports').at(-1)!.args[1] as { features: unknown[] };
    expect(last.features).toEqual([]);
  });

  it('tapping a pin calls onreport with its id', async () => {
    const onreport = vi.fn();
    render(LocatorMap, { coords, title: 'T', routeId: 'a--b--c', reports: [report('a', 'WATER', { lon: 18.41, lat: -33.95 })], onreport });
    rendered.features = [{ properties: { id: 'a' } }];
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 100, clientY: 50 });
    expect(onreport).toHaveBeenCalledWith('a');
    const q = calls.find((c) => c.name === 'queryRenderedFeatures')!;
    expect(q.args[1]).toEqual({ layers: ['reports'] });
  });

  it('a tap off every pin does nothing; in pick mode a tap picks and never opens a report', async () => {
    const onreport = vi.fn();
    const onpick = vi.fn();
    const props = { coords, title: 'T', routeId: 'a--b--c', reports: [report('a', 'WATER', { lon: 18.41, lat: -33.95 })], onreport };
    const { rerender } = render(LocatorMap, props);
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 100, clientY: 50 });
    expect(onreport).not.toHaveBeenCalled();
    rendered.features = [{ properties: { id: 'a' } }];
    await rerender({ ...props, onpick });
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 100, clientY: 50 });
    expect(onpick).toHaveBeenCalledTimes(1);
    expect(onreport).not.toHaveBeenCalled();
  });
});

describe('LocatorMap live position', () => {
  const coords = { lat: -33.95, lon: 18.4, zoom: 13 };
  const at = (lon: number, lat: number, accuracy = 12) => ({ lon, lat, accuracy });
  const layerIds = () => calls.filter((c) => c.name === 'addLayer').map((c) => (c.args[0] as { id: string }).id);
  const fits = () => calls.filter((c) => c.name === 'fitBounds').map((c) => c.args[0] as [[number, number], [number, number]]);

  it('position adds the dot and halo layers once and updates their data', async () => {
    const props = { coords, title: 'T', routeId: 'a--b--c' };
    const { rerender } = render(LocatorMap, { ...props, position: null });
    await rerender({ ...props, position: at(18.41, -33.95) });
    await rerender({ ...props, position: at(18.42, -33.95, 30) });
    const ids = layerIds();
    expect(ids.filter((i) => i === 'position-halo')).toHaveLength(1);
    expect(ids.filter((i) => i === 'position')).toHaveLength(1);
    // Above the report pins: the hiker's own dot is never hidden under one.
    expect(ids.indexOf('position-halo')).toBeGreaterThan(ids.indexOf('reports'));
    expect(ids.indexOf('position')).toBeGreaterThan(ids.indexOf('position-halo'));
    const data = calls.filter((c) => c.name === 'setData' && c.args[0] === 'position').at(-1)!.args[1] as {
      features: Array<{ geometry: { coordinates: number[] }; properties: { coordsAccuracyM: number } }>;
    };
    expect(data.features).toHaveLength(1);
    expect(data.features[0].geometry.coordinates).toEqual([18.42, -33.95]);
    expect(data.features[0].properties.coordsAccuracyM).toBe(30);
    await rerender({ ...props, position: null });
    const cleared = calls.filter((c) => c.name === 'setData' && c.args[0] === 'position').at(-1)!.args[1] as { features: unknown[] };
    expect(cleared.features).toEqual([]);
  });

  it('brings the dot into view when it appears, and does not follow it within the view', async () => {
    const props = { coords, title: 'T', routeId: 'a--b--c' };
    const { rerender } = render(LocatorMap, { ...props, position: null });
    expect(fits()).toHaveLength(0);
    await rerender({ ...props, position: at(18.5, -33.95) });
    expect(fits()).toHaveLength(1);
    const [[w, s], [e, n]] = fits()[0];
    expect([w, s, e, n]).toEqual([18.4, -33.95, 18.5, -33.95]); // the route pin and the dot
    await rerender({ ...props, position: at(18.6, -33.95) });
    expect(fits()).toHaveLength(1);
  });

  describe('when the dot walks off the map', () => {
    // A 300 x 200 map: 100 px per 0.01 degrees east of the route pin, which sits at x = 100.
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
      projected.at = ([lon]) => ({ x: 100 + (lon - 18.4) * 10_000, y: 100 });
    });
    afterEach(() => {
      vi.restoreAllMocks();
      projected.at = () => ({ x: 0, y: 0 });
    });
    const props = { coords, title: 'T', routeId: 'a--b--c' };

    it('frames it again when it leaves the view, or is cut by its edge', async () => {
      const { rerender } = render(LocatorMap, { ...props, position: at(18.401, -33.95) });
      expect(fits()).toHaveLength(1); // it appeared
      await rerender({ ...props, position: at(18.41, -33.95) }); // x = 200: in view
      expect(fits()).toHaveLength(1);
      await rerender({ ...props, position: at(18.4196, -33.95) }); // x = 296: cut by the edge
      expect(fits()).toHaveLength(2);
      expect(fits()[1]).toEqual([[18.4, -33.95], [18.4196, -33.95]]);
      await rerender({ ...props, position: at(18.39, -33.95) }); // x = 0
      expect(fits()).toHaveLength(3);
    });

    it('never moves the map while a report spot is being picked, and catches up after', async () => {
      const onpick = vi.fn();
      const { rerender } = render(LocatorMap, { ...props, position: at(18.401, -33.95) });
      await rerender({ ...props, position: at(18.45, -33.95), onpick });
      expect(fits()).toHaveLength(1);
      await rerender({ ...props, position: at(18.45, -33.95), onpick: undefined });
      expect(fits()).toHaveLength(2);
    });

    it('a dot that first appears during a pick waits too', async () => {
      const onpick = vi.fn();
      const { rerender } = render(LocatorMap, { ...props, position: null, onpick });
      await rerender({ ...props, position: at(18.401, -33.95), onpick });
      expect(fits()).toHaveLength(0);
      await rerender({ ...props, position: at(18.401, -33.95), onpick: undefined });
      expect(fits()).toHaveLength(1);
    });
  });

  it('a line that lands after the dot is framed together with it', async () => {
    const lineCoords: [number, number, number][] = [[18.4, -33.95, 100], [18.42, -33.95, 200]];
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ type: 'FeatureCollection', features: [] }) }));
    const props = { coords, title: 'T', routeId: 'a--b--c', hasLine: true };
    const { rerender } = render(LocatorMap, { ...props, position: at(18.5, -33.95) });
    await rerender({ ...props, position: at(18.5, -33.95), lineCoords });
    await vi.waitFor(() => expect(fits().at(-1)).toEqual([[18.4, -33.95], [18.5, -33.95]]));
    vi.unstubAllGlobals();
  });
});

describe('LocatorMap position row', () => {
  it('offers to open the position in a maps app and to copy it, beside the coordinates', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(LocatorMap, { coords: { lat: -33.9691, lon: 18.392, zoom: 15 }, title: 'Test Route', routeId: 'a--b--c' });
    expect(screen.getByText('-33.9691, 18.3920')).toBeTruthy();
    const open = screen.getByRole('link', { name: 'Open in Maps' });
    expect(open.getAttribute('href')).toContain('-33.9691,18.392');
    await fireEvent.click(screen.getByRole('button', { name: 'Copy position' }));
    expect(writeText).toHaveBeenCalledWith('-33.9691, 18.3920');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('LocatorMap position row, approximate and announced', () => {
  it('offers no Open in Maps for an area centroid, and announces Copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(LocatorMap, { coords: { lat: -33.97, lon: 18.39, zoom: 11 }, title: 'T', accuracyM: 3911, routeId: 'a--b--c' });
    expect(screen.queryByRole('link', { name: 'Open in Maps' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Copy position' }));
    expect((await screen.findByRole('status')).textContent).toBe('Position copied');
    vi.unstubAllGlobals();
  });
});

describe('LocatorMap route pin', () => {
  it('is waymark yellow with a dark outline, readable over forest and fynbos', () => {
    render(LocatorMap, { coords: { lat: -33.97, lon: 18.39, zoom: 15 }, title: 'T', routeId: 'a--b--c' });
    const made = calls.filter((c) => c.name === 'markerNew');
    expect(made.length).toBeGreaterThan(0);
    const opts = made[0].args[0] as { element?: HTMLElement };
    const body = opts.element?.querySelector('path');
    expect(body?.getAttribute('fill')).toBe('var(--ks-mark)');
    expect(body?.getAttribute('stroke')).toBe('var(--ks-ink)');
  });
});

describe('LocatorMap photo pins', () => {
  const coords = { lat: -33.95, lon: 18.41, zoom: 13 };
  const walk = { track: [[[18.4, -33.95], [18.42, -33.96]] as [number, number][]], route: null };
  const pins = [{ id: 'ph1', at: [18.41, -33.955] as [number, number] }, { id: 'ph2', at: [18.415, -33.957] as [number, number] }];

  it('pins become a source and a layer, drawn as the main map draws photo pins', () => {
    render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, pins });
    const source = calls.find((c) => c.name === 'addSource' && c.args[0] === 'photo-pins');
    expect(source).toBeTruthy();
    const layer = calls.find((c) => c.name === 'addLayer' && (c.args[0] as { id: string }).id === 'photo-pins')!.args[0] as
      { source: string; minzoom?: number; paint: Record<string, unknown> };
    expect(layer.source).toBe('photo-pins');
    expect(layer.paint['circle-color']).toBe('#ffffff');
    expect(layer.paint['circle-stroke-color']).toBe('#2f5d4e');
    // A long walk is framed from far out: the pins show at any zoom.
    expect(layer.minzoom).toBeUndefined();
    const data = calls.filter((c) => c.name === 'setData' && c.args[0] === 'photo-pins').at(-1)!.args[1] as GeoJSON.FeatureCollection;
    expect(data.features.map((f) => [f.properties?.id, (f.geometry as GeoJSON.Point).coordinates])).toEqual([
      ['ph1', [18.41, -33.955]], ['ph2', [18.415, -33.957]]
    ]);
  });

  it("a walk's own line is drawn as the main map draws the chosen one", () => {
    render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk });
    // Its layers go on once the style has loaded.
    const paint = (id: string) => (calls.find((c) => c.name === 'addLayer' && (c.args[0] as { id: string }).id === id)!.args[0] as { paint: unknown }).paint;
    expect(paint('summary-track')).toEqual({ 'line-color': '#2f5d4e', 'line-width': 4.2, 'line-opacity': 1 });
    expect(paint('summary-track-casing')).toMatchObject({ 'line-color': '#fafaf7' });
  });

  it('a change of pins redraws them', async () => {
    const { rerender } = render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, pins });
    await rerender({ pins: [pins[1]] });
    const data = calls.filter((c) => c.name === 'setData' && c.args[0] === 'photo-pins').at(-1)!.args[1] as GeoJSON.FeatureCollection;
    expect(data.features.map((f) => f.properties?.id)).toEqual(['ph2']);
  });

  it('a tap on a pin calls onpin with its id; a tap on nothing does not', async () => {
    const onpin = vi.fn();
    render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, pins, onpin });
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 10, clientY: 10 });
    expect(onpin).not.toHaveBeenCalled();
    rendered.features = [{ properties: { id: 'ph2' } }];
    await fireEvent.click(screen.getByTestId('locator-map'), { clientX: 40, clientY: 50 });
    expect(onpin).toHaveBeenCalledWith('ph2');
    const q = calls.filter((c) => c.name === 'queryRenderedFeatures').at(-1)!;
    expect((q.args[1] as { layers: string[] }).layers).toEqual(['photo-pins']);
  });

  it('with no pins given, no pin source is added', () => {
    render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk });
    expect(calls.find((c) => c.name === 'addSource' && c.args[0] === 'photo-pins')).toBeUndefined();
  });
});

describe('LocatorMap handles', () => {
  const coords = { lat: -33.95, lon: 18.41, zoom: 13 };
  const run: [number, number][] = [[18.4, -33.95], [18.41, -33.95], [18.42, -33.96]];
  const walk = { track: [run], route: [run, [[18.43, -33.96], [18.44, -33.96]] as [number, number][]] };
  const handles = [{ id: 'start' as const, at: run[0] }, { id: 'end' as const, at: run[2] }];
  const knobs = () => [...document.querySelectorAll<HTMLElement>('[data-handle]')];
  const markers = () => calls.filter((c) => c.name === 'markerAt').map((c) => c.args[0]);
  // jsdom has no PointerEvent: one of the mouse is heard by its type.
  const point = (el: Element, type: string, clientX: number, clientY: number) => fireEvent(el, new MouseEvent(`pointer${type}`, { clientX, clientY, bubbles: true, cancelable: true }));
  // As the mock's unproject has it, the other way round.
  const onScreen = () => { projected.at = ([lon, lat]) => ({ x: (lon - 18) * 1000, y: (-34 - lat) * 1000 }); };
  afterEach(() => { projected.at = () => ({ x: 0, y: 0 }); });

  it('are two knobs of 44 px that screen readers pass over, and follow where they are said to be', async () => {
    const { rerender } = render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, handles, onhandle: vi.fn() });
    expect(knobs().map((k) => [k.dataset.handle, k.getAttribute('aria-hidden'), k.style.width, k.style.height])).toEqual([
      ['start', 'true', '44px', '44px'], ['end', 'true', '44px', '44px']
    ]);
    expect(markers()).toEqual([run[0], run[2]]);
    await rerender({ handles: [handles[0], { id: 'end', at: run[1] }] });
    expect(markers().at(-1)).toEqual(run[1]);
    expect(knobs()).toHaveLength(2);
  });

  it('one dragged says where it was dropped, once, and goes where the page then has it', async () => {
    onScreen();
    const onhandle = vi.fn();
    render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, handles, onhandle });
    const end = knobs()[1];
    // Taken hold of 10 px from its point, which stays 10 px from the finger.
    await point(end, 'down', 430, -40);
    await point(end, 'move', 420, -50);
    expect(onhandle).not.toHaveBeenCalled();
    await point(end, 'up', 420, -50);
    expect(onhandle).toHaveBeenCalledOnce();
    const [id, [lon, lat]] = onhandle.mock.calls[0];
    expect(id).toBe('end');
    expect(lon).toBeCloseTo(18.41);
    expect(lat).toBeCloseTo(-33.95);
    // The page moved it nowhere: it is back.
    await vi.waitFor(() => expect(markers().at(-1)).toEqual(run[2]));
  });

  it('a tap on one, or a drag the phone took for itself, drops nothing', async () => {
    onScreen();
    const onhandle = vi.fn();
    render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, handles, onhandle });
    const [start] = knobs();
    await point(start, 'down', 400, -50);
    await point(start, 'up', 400, -50);
    await point(start, 'down', 400, -50);
    await point(start, 'move', 440, -50);
    await point(start, 'cancel', 440, -50);
    expect(onhandle).not.toHaveBeenCalled();
    expect(markers().at(-1)).toEqual(run[0]);
  });

  it('a second finger on one does not take it from the first', async () => {
    onScreen();
    const onhandle = vi.fn();
    render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, handles, onhandle });
    const [start] = knobs();
    const finger = (type: string, clientX: number, pointerId: number) =>
      fireEvent(start, Object.assign(new MouseEvent(`pointer${type}`, { clientX, clientY: -50, bubbles: true, cancelable: true }), { pointerId }));
    await finger('down', 400, 1);
    await finger('move', 405, 1);
    await finger('move', 440, 2);
    await finger('up', 440, 2);
    expect(onhandle).not.toHaveBeenCalled();
    await finger('up', 405, 1);
    expect(onhandle.mock.calls[0][1][0]).toBeCloseTo(18.405);
  });

  it('with them the part is drawn again as it changes, and the recording under it has its gaps', async () => {
    const { rerender } = render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, handles, onhandle: vi.fn() });
    const added = calls.find((c) => c.name === 'addSource' && c.args[0] === 'summary-route')!.args[1] as { data: GeoJSON.Feature };
    expect(added.data.geometry).toEqual({ type: 'MultiLineString', coordinates: walk.route });
    expect(calls.find((c) => c.name === 'fitBounds')!.args[0]).toEqual([[18.4, -33.96], [18.44, -33.95]]);
    await rerender({ lines: { ...walk, track: [run.slice(0, 2)] } });
    const drawn = calls.filter((c) => c.name === 'setData' && c.args[0] === 'summary-track').at(-1)!.args[1] as GeoJSON.Feature;
    expect(drawn.geometry).toEqual({ type: 'MultiLineString', coordinates: [run.slice(0, 2)] });
  });

  it('closed, its map leaves another on the page its tiles', () => {
    vi.mocked(removeProtocol).mockClear();
    const page = render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk });
    const form = render(LocatorMap, { coords, title: 'T', routeId: '', lines: walk, handles, onhandle: vi.fn() });
    form.unmount();
    expect(removeProtocol).not.toHaveBeenCalled();
    page.unmount();
    expect(removeProtocol).toHaveBeenCalledOnce();
  });

  it('without them nothing is added or drawn again', async () => {
    const { rerender } = render(LocatorMap, { coords, title: 'T', routeId: '', lines: { track: [run], route: run } });
    expect(knobs()).toEqual([]);
    const added = calls.find((c) => c.name === 'addSource' && c.args[0] === 'summary-route')!.args[1] as { data: GeoJSON.Feature };
    expect(added.data.geometry).toEqual({ type: 'LineString', coordinates: run });
    expect(calls.find((c) => c.name === 'fitBounds')!.args[1]).toEqual({ padding: 24, maxZoom: 15 });
    await rerender({ lines: { track: [run.slice(0, 2)], route: run } });
    expect(calls.some((c) => c.name === 'setData' && c.args[0] === 'summary-track')).toBe(false);
  });
});
