import { OWN_LINE_LAYERS } from '$lib/tracks/layer';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_VISIBILITY, layerVisibility } from '$lib/map/layer-groups';
import type { HikeSession } from '$lib/hike/session.svelte';
import type { HikeProgress } from '$lib/hike/progress';
import { totalDistanceM, type Point3 } from '$lib/map/profile';
import { haversineM } from '$lib/map/snap';
import {
  FAINT_OPACITY,
  FAINT_WHEN_HIKING,
  HIDDEN_WHEN_HIKING,
  HIKE_OFF_SOURCE,
  HIKE_ROUTE_SOURCE,
  FRAME_PADDING,
  GUIDE_LAYERS,
  createHikingLayers,
  splitHike
} from './hiking-layers';

interface Layer { id: string; type: string; layout: Record<string, unknown>; paint: Record<string, unknown>; filter?: unknown }

/** A map that keeps its layers' layout, paint and filters, and records every change made to them. */
function stubMap(layers: Partial<Layer>[]) {
  const byId = new Map<string, Layer>();
  const add = (l: Partial<Layer>) => byId.set(l.id!, { type: 'line', layout: {}, paint: {}, ...l } as Layer);
  layers.forEach(add);
  const sources = new Map<string, { data: unknown; setData(d: unknown): void }>();
  const calls: unknown[][] = [];
  const images = new Set<string>();
  const map = {
    calls,
    byId,
    sources,
    add,
    remove: (id: string) => byId.delete(id),
    getLayer: (id: string) => byId.get(id),
    getLayoutProperty: (id: string, name: string) => byId.get(id)?.layout[name],
    setLayoutProperty(id: string, name: string, value: unknown) {
      calls.push(['layout', id, name, value]);
      const l = byId.get(id);
      if (!l) throw new Error(`no layer ${id}`);
      l.layout[name] = value;
    },
    getPaintProperty: (id: string, name: string) => byId.get(id)?.paint[name],
    setPaintProperty(id: string, name: string, value: unknown) {
      calls.push(['paint', id, name, value]);
      const l = byId.get(id);
      if (!l) throw new Error(`no layer ${id}`);
      l.paint[name] = value;
    },
    getFilter: (id: string) => byId.get(id)?.filter,
    setFilter(id: string, value: unknown) {
      calls.push(['filter', id, value]);
      const l = byId.get(id);
      if (!l) throw new Error(`no layer ${id}`);
      l.filter = value ?? undefined;
    },
    getSource: (id: string) => sources.get(id),
    addSource(id: string, spec: { data: unknown }) {
      calls.push(['addSource', id]);
      const s = { data: spec.data, setData(d: unknown) { s.data = d; } };
      sources.set(id, s);
    },
    addLayer(spec: Partial<Layer> & { layout?: Record<string, unknown>; paint?: Record<string, unknown> }) {
      calls.push(['addLayer', spec.id]);
      add({ ...spec, layout: { ...(spec.layout ?? {}) }, paint: { ...(spec.paint ?? {}) } });
    },
    hasImage: (id: string) => images.has(id),
    addImage: (id: string) => void images.add(id),
    fitBounds(box: unknown, opts: unknown) {
      calls.push(['fitBounds', box, opts]);
    }
  };
  return map;
}

// About 1000 m along the equator.
const LINE: Point3[] = [[0, 0, 0], [0.003, 0, 0], [0.006, 0, 0], [0.009, 0, 0]];

function progress(p: Partial<HikeProgress>): HikeProgress {
  return {
    phase: 'out', doneM: 0, leftM: null, leftLabel: null, alongM: null, furthestM: 0, joinedAtM: null,
    offM: null, off: false, toStart: null, toRoute: null, turnedNow: false, status: null, fallCount: 0, ...p
  };
}

function session(p: Partial<HikeProgress> | null, names: string[] = []): HikeSession {
  return {
    hikeId: 'h1',
    plan: { source: 'route', routeIds: ['r'], label: 'R', shape: 'out-and-back', coords: LINE, regionId: 'cape-town' },
    record: false,
    startedAt: 0,
    progress: p ? progress(p) : null,
    items: names.map((name, i) => ({ id: `i${i}`, name, kind: 'viewpoint', own: false, lon: 0, lat: 0, alongM: 0, offM: 0, side: 'left' as const })),
    notices: { shownIds: [], lastNoticeAtWalkedM: null, passed: [] },
    notice: null,
    crumbs: [],
    peek: false, lastFixAt: null
  };
}

describe('hiking layers', () => {
  afterEach(() => layerVisibility.set({ ...DEFAULT_VISIBILITY }));

  it('hides every layer the hike does not need that is on the map, and skips the ones that are not', () => {
    const map = stubMap([{ id: 'pins' }, { id: 'area-fill', type: 'fill' }, { id: 'explore-places', type: 'symbol' }, { id: 'paths' }]);
    const layers = createHikingLayers(map as never);
    expect(() => layers.update('hiking', session(null), null)).not.toThrow();
    const hidden = map.calls.filter((c) => c[0] === 'layout' && c[2] === 'visibility' && c[3] === 'none').map((c) => c[1]);
    expect(hidden.sort()).toEqual(['area-fill', 'explore-places', 'pins']);
    expect(HIDDEN_WHEN_HIKING).toEqual(expect.arrayContaining([
      'pins', 'pins-cluster', 'area-fill', 'area-line', 'area-label', 'area-trails', 'parks-fill', 'own-places-fill',
      'explore-places', 'own-hikes-line', 'hike-all-line'
    ]));
    expect(HIDDEN_WHEN_HIKING).not.toContain('paths');
  });

  it("hides every one of the hiker's own lines", () => {
    expect(HIDDEN_WHEN_HIKING).toEqual(expect.arrayContaining([...OWN_LINE_LAYERS]));
  });

  it('puts each hidden layer back as it was: one the Layers sheet had off stays off', () => {
    const map = stubMap([{ id: 'pins' }, { id: 'pins-cluster', layout: { visibility: 'none' } }, { id: 'own-hikes-line', layout: { visibility: 'visible' } }]);
    const layers = createHikingLayers(map as never);
    layers.update('hiking', session(null), null);
    expect(map.byId.get('pins')!.layout.visibility).toBe('none');
    expect(map.byId.get('own-hikes-line')!.layout.visibility).toBe('none');
    layers.update('planning', session(null), null);
    expect(map.byId.get('pins')!.layout.visibility).toBe('visible');
    expect(map.byId.get('pins-cluster')!.layout.visibility).toBe('none');
    expect(map.byId.get('own-hikes-line')!.layout.visibility).toBe('visible');
  });

  it('hides a layer added again while hiking (a region switch), and never throws on one that went away', () => {
    const map = stubMap([{ id: 'pins' }, { id: 'area-fill', type: 'fill' }]);
    const layers = createHikingLayers(map as never);
    layers.update('hiking', session(null), null);
    map.remove('area-fill');
    map.remove('pins');
    map.add({ id: 'pins' });
    layers.update('hiking', session(null), null);
    expect(map.byId.get('pins')!.layout.visibility).toBe('none');
    expect(() => layers.update('planning', session(null), null)).not.toThrow();
    expect(map.byId.get('pins')!.layout.visibility).toBe('visible');
  });

  it('fades the faint layers and gives back their exact paint on planning', () => {
    const band = ['interpolate', ['linear'], ['zoom'], 12, 1, 14, 0.5];
    const map = stubMap([{ id: 'paths', paint: { 'line-opacity': band } }, { id: 'parks-label', type: 'symbol' }]);
    const layers = createHikingLayers(map as never);
    expect(FAINT_WHEN_HIKING).toEqual(expect.arrayContaining(['paths', 'parks-label', 'own-places-label']));
    layers.update('hiking', session(null), null);
    expect(map.byId.get('paths')!.paint['line-opacity']).toBe(FAINT_OPACITY);
    expect(map.byId.get('parks-label')!.paint['text-opacity']).toBe(FAINT_OPACITY);
    // Faint is not hidden: no visibility change.
    expect(map.byId.get('paths')!.layout.visibility).toBeUndefined();
    layers.update('planning', session(null), null);
    expect(map.byId.get('paths')!.paint['line-opacity']).toBe(band);
    expect(map.byId.get('parks-label')!.paint['text-opacity']).toBeUndefined();
  });

  it('keeps only the landmarks along the hike, and restores each landmark filter exactly', () => {
    const own = ['==', ['get', 'kind'], 'viewpoint'];
    const map = stubMap([{ id: 'pois-viewpoint', type: 'symbol', filter: own }, { id: 'landmark-places', type: 'symbol' }]);
    const layers = createHikingLayers(map as never);
    layers.update('hiking', session(null, ['Breakfast Rock', 'Waterfall']), null);
    const names = ['in', ['get', 'name'], ['literal', ['Breakfast Rock', 'Waterfall']]];
    expect(map.byId.get('pois-viewpoint')!.filter).toEqual(['all', own, names]);
    expect(map.byId.get('landmark-places')!.filter).toEqual(names);
    layers.update('planning', session(null), null);
    expect(map.byId.get('pois-viewpoint')!.filter).toBe(own);
    expect(map.byId.get('landmark-places')!.filter).toBeUndefined();
  });

  it('leaves the peaks alone: they orient the map', () => {
    const own = ['>=', ['to-number', ['get', 'ele'], 0], 1000];
    const map = stubMap([{ id: 'peaks-headline', type: 'symbol', filter: own }, { id: 'peaks-dot', type: 'symbol' }, { id: 'pois-viewpoint', type: 'symbol' }]);
    createHikingLayers(map as never).update('hiking', session(null, ['Breakfast Rock']), null);
    expect(map.byId.get('peaks-headline')!.filter).toBe(own);
    expect(map.byId.get('peaks-dot')!.filter).toBeUndefined();
    expect(map.byId.get('pois-viewpoint')!.filter).toEqual(['in', ['get', 'name'], ['literal', ['Breakfast Rock']]]);
    expect(map.calls.filter((c) => c[0] === 'filter' && String(c[1]).startsWith('peaks'))).toEqual([]);
  });

  it('filters no landmark while there is no session or nothing along the hike', () => {
    const map = stubMap([{ id: 'pois-viewpoint', type: 'symbol' }]);
    const layers = createHikingLayers(map as never);
    layers.update('hiking', null, null);
    layers.update('hiking', session(null, []), null);
    expect(map.calls.filter((c) => c[0] === 'filter')).toEqual([]);
  });

  it('gives a Layers-sheet layer back as the sheet says on planning, even when it changed while hiking', () => {
    const map = stubMap([{ id: 'own-hikes-line', layout: { visibility: 'visible' } }, { id: 'pins' }]);
    const layers = createHikingLayers(map as never);
    layerVisibility.set({ ...DEFAULT_VISIBILITY, myTracks: true });
    layers.update('hiking', session(null), null);
    // The sheet turns the hiker's own lines off while hiking (MapView applies it: 'none').
    layerVisibility.set({ ...DEFAULT_VISIBILITY, myTracks: false });
    map.byId.get('own-hikes-line')!.layout.visibility = 'none';
    layers.update('hiking', session(null), null);
    layers.update('planning', session(null), null);
    expect(map.byId.get('own-hikes-line')!.layout.visibility).toBe('none');
    expect(map.byId.get('pins')!.layout.visibility).toBe('visible');
  });

  it('draws the hike as done and to go, split where the hiker is', () => {
    const map = stubMap([]);
    const layers = createHikingLayers(map as never);
    layers.update('hiking', session({ alongM: 400 }), null);
    for (const id of ['hike-line-done', 'hike-line-togo', 'hike-line-arrows', 'hike-line-off']) expect(map.byId.get(id)).toBeDefined();
    const data = map.sources.get(HIKE_ROUTE_SOURCE)!.data as GeoJSON.FeatureCollection<GeoJSON.LineString>;
    const done = data.features.find((f) => f.properties!.part === 'done')!.geometry.coordinates as Point3[];
    const togo = data.features.find((f) => f.properties!.part === 'togo')!.geometry.coordinates as Point3[];
    expect(totalDistanceM(done)).toBeCloseTo(400, 0);
    expect(totalDistanceM(togo)).toBeCloseTo(totalDistanceM(LINE) - 400, 0);
    expect(done[done.length - 1]).toEqual(togo[0]);
  });

  it('on the way back the part still to go is back to the start, drawn the way it is walked', () => {
    const { done, togo } = splitHike(LINE, progress({ phase: 'back', alongM: 400 }));
    expect(haversineM(togo[0] as [number, number], [LINE[0][0], LINE[0][1]])).toBeGreaterThan(390);
    expect(togo[togo.length - 1].slice(0, 2)).toEqual([0, 0]);
    expect(totalDistanceM(done as Point3[])).toBeCloseTo(totalDistanceM(LINE) - 400, 0);
  });

  it('on a free walk, draws the way walked from the crumbs and keeps every landmark', () => {
    const map = stubMap([{ id: 'landmarks', type: 'symbol' }]);
    const layers = createHikingLayers(map as never);
    const crumbs = [[0, 0], [0, 0.001], [0.001, 0.001]].map(([lon, lat], i) => ({ lon, lat, at: i, accuracy: 5 }));
    const free: HikeSession = {
      ...session({ phase: 'free', alongM: null, doneM: 200, leftM: null }, ['Bench']),
      plan: { source: 'free', routeIds: [], label: 'Free walk', shape: null, coords: [], regionId: 'cape-town' },
      crumbs
    };
    layers.update('hiking', free, null);
    const data = map.sources.get(HIKE_ROUTE_SOURCE)!.data as GeoJSON.FeatureCollection<GeoJSON.LineString>;
    expect(data.features.map((f) => f.properties!.part)).toEqual(['done']);
    expect(data.features[0].geometry.coordinates).toEqual([[0, 0], [0, 0.001], [0.001, 0.001]]);
    expect(map.getFilter('landmarks')).toBeUndefined();
  });

  it('before the start the whole line is still to go', () => {
    const { done, togo } = splitHike(LINE, progress({ phase: 'to-start', alongM: null }));
    expect(done).toEqual([]);
    expect(togo).toEqual(LINE);
  });

  it('off the route, draws a line from the hiker to the nearest point of it', () => {
    const map = stubMap([]);
    const layers = createHikingLayers(map as never);
    layers.update('hiking', session({ alongM: 300, off: true, toRoute: { point: [0.0027, 0], side: 'left' } }), [0.0027, 0.0005]);
    const off = map.sources.get(HIKE_OFF_SOURCE)!.data as GeoJSON.FeatureCollection<GeoJSON.LineString>;
    expect(off.features[0].geometry.coordinates).toEqual([[0.0027, 0.0005], [0.0027, 0]]);
  });

  it('draws again only when the progress changes, and empties the hike line on planning', () => {
    const map = stubMap([]);
    const layers = createHikingLayers(map as never);
    const s = session({ alongM: 400 });
    layers.update('hiking', s, null);
    const route = map.sources.get(HIKE_ROUTE_SOURCE)!;
    const first = route.data;
    layers.update('hiking', s, null);
    expect(route.data).toBe(first);
    layers.update('hiking', { ...s, progress: progress({ alongM: 500 }) }, null);
    expect(route.data).not.toBe(first);
    layers.update('planning', s, null);
    expect((route.data as GeoJSON.FeatureCollection).features).toEqual([]);
  });

  it('colours the hike from the palette: no orange guide colour, no terracotta', () => {
    const map = stubMap([]);
    createHikingLayers(map as never).update('hiking', session({ alongM: 400 }), null);
    const paints = JSON.stringify(['hike-line-done', 'hike-line-togo', 'hike-line-off'].map((id) => map.byId.get(id)!.paint)).toLowerCase();
    expect(paints).toContain('#3f7a66');
    // The warn tone, as the strip's off-route line: --ks-danger-ink.
    expect(paints).toContain('#8c1d18');
    expect(paints).not.toContain('#c2410c');
    expect(paints).not.toContain('#c1663f');
  });

  it("hides Navigate here's guide line", () => {
    const map = stubMap(GUIDE_LAYERS.map((id) => ({ id })));
    const layers = createHikingLayers(map as never);
    layers.update('hiking', session(null), null);
    for (const id of GUIDE_LAYERS) expect(map.byId.get(id)!.layout.visibility).toBe('none');
    layers.update('planning', session(null), null);
    for (const id of GUIDE_LAYERS) expect(map.byId.get(id)!.layout.visibility).toBe('visible');
  });

  it('frames the hike and the hiker once per hike: not on updates, nor back from the peek', () => {
    const map = stubMap([]);
    const layers = createHikingLayers(map as never);
    const fits = () => map.calls.filter((c) => c[0] === 'fitBounds');
    layers.update('planning', session(null), null);
    expect(fits()).toEqual([]);
    layers.update('hiking', session({ alongM: 400 }), [0.004, 0.002]);
    expect(fits()).toEqual([['fitBounds', [[0, 0], [0.009, 0.002]], expect.objectContaining({ padding: FRAME_PADDING })]]);
    layers.update('hiking', session({ alongM: 500 }), [0.005, 0]);
    layers.update('planning', session({ alongM: 500 }), null);
    layers.update('hiking', session({ alongM: 500 }), null);
    expect(fits()).toHaveLength(1);
    // Another hike is framed afresh.
    layers.update('hiking', { ...session(null), hikeId: 'h2' }, null);
    expect(fits()).toHaveLength(2);
  });
});
