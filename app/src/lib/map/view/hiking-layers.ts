/**
 * The map in hiking mode: what the hike does not need is hidden (`visibility: none`, so it is not
 * rendered and W1's tap code never gathers it), paths and place names go faint, the base map's
 * landmarks are cut down to those along the hike, and the hiked line is drawn as done and to go.
 * Back in planning (the peek passes planning too) every layer gets back exactly what it had.
 */
import { onDestroy } from 'svelte';
import { get, toStore } from 'svelte/store';
import type { FeatureCollection, LineString, Position } from 'geojson';
import type { FilterSpecification, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { hikeSession, type HikeSession } from '$lib/hike/session.svelte';
import type { HikeProgress } from '$lib/hike/progress';
import { WASH_LAYERS } from '$lib/map/area-layers';
import { TRAIL_LAYERS } from '$lib/map/area-style';
import { EXPLORE_LAYER } from '$lib/map/explore-layer';
import { LAYER_GROUPS, layerVisibility, type GroupId } from '$lib/map/layer-groups';
import { HIKE_LINE_LAYERS } from '$lib/map/multi-day-layer';
import { cumulativeDistanceM, pointAtDistance, type Point3 } from '$lib/map/profile';
import { ARROW_IMAGE, arrowImage, routeArrowLayout, routeArrowPaint } from '$lib/map/route-lines';
import { livePosition } from '$lib/position/live';
import type { MapHost } from './host';
import { BASE_LANDMARK_LAYERS } from './tap-gather';

export type MapMode = 'planning' | 'hiking';

/** Navigate here's (or a followed line's) way to go, from trip-layers' addGuideLayers. */
export const GUIDE_LAYERS: readonly string[] = ['guide-casing', 'guide-solid', 'guide-approx', 'guide-straight', 'guide-straight-label'];

/**
 * Hidden while hiking: the planning map's route pins and clusters, the area washes and their trail
 * lines, the place tints, Explore's places, My tracks, the multi-day hike drawn whole or by day,
 * the trip, the guide line, and the selected route's own line (the hiked line takes its place). A multi-day hike's
 * warnings and nights stay: they are about the ground being walked.
 */
export const HIDDEN_WHEN_HIKING: readonly string[] = [
  'pins', 'pins-cluster', 'pins-cluster-count', 'uncertainty',
  ...WASH_LAYERS, 'area-entered-fill', 'area-entered-line', 'area-trail-label',
  ...TRAIL_LAYERS,
  'parks-fill', 'own-places-fill',
  EXPLORE_LAYER,
  'my-tracks-casing', 'my-tracks-line', 'my-tracks-marks', 'my-tracks-mark-label',
  'hike-all-casing', 'hike-all-line', 'hike-all-name',
  ...HIKE_LINE_LAYERS, 'hike-day-badge', 'hike-day-number',
  'trip-line', 'trip-badge', 'trip-label',
  ...GUIDE_LAYERS,
  'route-line-casing', 'route-line', 'route-line-active', 'route-line-arrows'
];

/** Faint while hiking, by the paint property that fades each: still there to read the ground by. */
const FAINT_PAINT: Record<string, 'line-opacity' | 'text-opacity'> = {
  paths: 'line-opacity',
  'paths-bike-only': 'line-opacity',
  'parks-outline': 'line-opacity',
  'own-places-outline': 'line-opacity',
  'parks-label': 'text-opacity',
  'own-places-label': 'text-opacity'
};
export const FAINT_WHEN_HIKING: readonly string[] = Object.keys(FAINT_PAINT);
/** As faint as a quieted landmark (explore-layer's QUIET_OPACITY). */
export const FAINT_OPACITY = 0.35;

/**
 * The landmarks cut down to those along the hike: the written landmarks and the tiles' POIs. Not the
 * peaks: they are the base map's orientation and stay as they are.
 */
export const FILTERED_LANDMARK_LAYERS: readonly string[] = BASE_LANDMARK_LAYERS.filter((id) => !id.startsWith('peaks'));

/** The Layers sheet's group for each layer it owns: on planning the sheet says how it comes back. */
const SHEET_GROUP = new Map<string, GroupId>(
  (Object.entries(LAYER_GROUPS) as [GroupId, string[]][]).flatMap(([g, ids]) => ids.map((id): [string, GroupId] => [id, g]))
);

export const HIKE_ROUTE_SOURCE = 'hike-route';
export const HIKE_OFF_SOURCE = 'hike-off-route';

// The palette's tokens (app.css) as the map needs them, plain hex.
/** --ks-accent: the way still to go. */
const TOGO_COLOUR = '#3f7a66';
/** color-mix(in srgb, var(--ks-accent) 45%, var(--ks-surface)): the way already walked, quieter. */
const DONE_COLOUR = '#a6c0b6';
/** --ks-danger-ink: the warn tone (as the strip's off-route line), for the way back to the line. */
const WARN_COLOUR = '#8c1d18';
/** The edge between the hike line and the ground: --ks-surface. */
const CASING_COLOUR = '#fafaf7';

const empty = (): FeatureCollection<LineString> => ({ type: 'FeatureCollection', features: [] });
const part = (name: string): FilterSpecification => ['==', ['get', 'part'], name];

function hikeLayers(): LayerSpecification[] {
  const width = (lo: number, hi: number) => ['interpolate', ['linear'], ['zoom'], 10, lo, 16, hi] as never;
  return [
    {
      id: 'hike-line-casing', type: 'line', source: HIKE_ROUTE_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': CASING_COLOUR, 'line-width': width(6, 11), 'line-opacity': 0.9 }
    },
    {
      id: 'hike-line-done', type: 'line', source: HIKE_ROUTE_SOURCE, filter: part('done'),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': DONE_COLOUR, 'line-width': width(3, 5) }
    },
    {
      id: 'hike-line-togo', type: 'line', source: HIKE_ROUTE_SOURCE, filter: part('togo'),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': TOGO_COLOUR, 'line-width': width(4, 8) }
    },
    {
      // The route lines' own arrows, on the way still to go, drawn the way it is walked.
      id: 'hike-line-arrows', type: 'symbol', source: HIKE_ROUTE_SOURCE, filter: part('togo'),
      layout: routeArrowLayout(),
      paint: routeArrowPaint()
    },
    {
      id: 'hike-line-off', type: 'line', source: HIKE_OFF_SOURCE,
      layout: { 'line-cap': 'round' },
      paint: { 'line-color': WARN_COLOUR, 'line-width': width(2, 4), 'line-dasharray': [2, 1.5] }
    }
  ];
}

/** The plan's line up to `m` and from `m`, cut at the point that far along. */
function cutAt(coords: Point3[], m: number): [Position[], Position[]] {
  const cum = cumulativeDistanceM(coords);
  const at = pointAtDistance(coords, m);
  let i = cum.findIndex((d) => d > m);
  if (i < 0) i = coords.length;
  return [[...coords.slice(0, i), at], [at, ...coords.slice(i)]];
}

/**
 * The line walked and the line still to go, at `progress.alongM`. Before the start the whole line
 * is to go; on the way back of an out-and-back the way to go is back to the start, reversed so it
 * runs as it is walked, and the far part has been walked.
 */
export function splitHike(coords: Point3[], progress: HikeProgress | null): { done: Position[]; togo: Position[] } {
  if (coords.length < 2) return { done: [], togo: [] };
  const m = progress?.alongM;
  if (m === null || m === undefined || progress?.phase === 'to-start') return { done: [], togo: coords.slice() };
  const [before, after] = cutAt(coords, m);
  return progress?.phase === 'back' ? { done: after, togo: before.reverse() } : { done: before, togo: after };
}

type MapLike = Pick<
  MapLibreMap,
  | 'getLayer' | 'getLayoutProperty' | 'setLayoutProperty' | 'getPaintProperty' | 'setPaintProperty'
  | 'getFilter' | 'setFilter' | 'getSource' | 'addSource' | 'addLayer' | 'hasImage' | 'addImage' | 'fitBounds'
>;

/** Room for the strip at the top, the bar at the bottom and the map's buttons at the right. */
export const FRAME_PADDING = { top: 150, bottom: 110, left: 40, right: 70 };

/** The box around the plan's line and the hiker, if there is anything to frame. */
export function hikeBounds(coords: Point3[], here: [number, number] | null): [[number, number], [number, number]] | null {
  const pts: Position[] = here ? [...coords, here] : coords;
  if (!pts.length) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of pts) {
    w = Math.min(w, lon); e = Math.max(e, lon);
    s = Math.min(s, lat); n = Math.max(n, lat);
  }
  return [[w, s], [e, n]];
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Hiking mode on one map. `update` may be called as often as anything changes, or the style was
 * replaced: it changes a layer only when the layer is not already as hiking mode wants it, and then
 * keeps what the layer had, to give back on planning.
 */
export function createHikingLayers(map: MapLike) {
  // What each changed layer had before: visibility, faint paint, landmark filter.
  const shown = new Map<string, unknown>();
  const paints = new Map<string, unknown>();
  const filters = new Map<string, { before: unknown; ours: unknown }>();
  let drawn: { progress: unknown; plan: unknown; here: unknown } | null = null;
  // The hike the camera was put on: once per hike, never again on an update or after the peek.
  let framed: string | null = null;

  const has = (id: string) => !!map.getLayer(id);

  function hide(): void {
    for (const id of HIDDEN_WHEN_HIKING) {
      if (!has(id)) continue;
      const now = map.getLayoutProperty(id, 'visibility');
      // Already hidden by us: leave it. Otherwise (first time, or added again since) keep what it is.
      if (now === 'none' && shown.has(id)) continue;
      shown.set(id, now);
      if (now !== 'none') map.setLayoutProperty(id, 'visibility', 'none');
    }
    for (const [id, prop] of Object.entries(FAINT_PAINT)) {
      if (!has(id)) continue;
      const now = map.getPaintProperty(id, prop);
      if (now === FAINT_OPACITY && paints.has(id)) continue;
      paints.set(id, now);
      map.setPaintProperty(id, prop, FAINT_OPACITY);
    }
  }

  function keepLandmarks(names: string[]): void {
    // Nothing known along the hike (no session, or its landmarks not read yet): filter nothing out.
    if (!names.length) return restoreFilters();
    const only: FilterSpecification = ['in', ['get', 'name'], ['literal', names]];
    for (const id of FILTERED_LANDMARK_LAYERS) {
      if (!has(id)) continue;
      const now = map.getFilter(id);
      const had = filters.get(id);
      // Ours and for these names: nothing to do. Changed by someone else since: that is the new before.
      const before = had && same(now, had.ours) ? had.before : now;
      const ours = before ? (['all', before, only] as unknown as FilterSpecification) : only;
      if (had && same(now, ours)) continue;
      filters.set(id, { before, ours });
      map.setFilter(id, ours);
    }
  }

  function restoreFilters(): void {
    for (const [id, { before }] of filters) if (has(id)) map.setFilter(id, (before ?? null) as FilterSpecification | null);
    filters.clear();
  }

  function restore(): void {
    // A layer the Layers sheet owns comes back as the sheet says now: it may have been switched
    // while hiking. Any other comes back as it was.
    const sheet = get(layerVisibility);
    for (const [id, before] of shown) {
      if (!has(id)) continue;
      const group = SHEET_GROUP.get(id);
      const value = group ? (sheet[group] ? 'visible' : 'none') : ((before ?? 'visible') as 'visible' | 'none');
      map.setLayoutProperty(id, 'visibility', value);
    }
    for (const [id, before] of paints) if (has(id)) map.setPaintProperty(id, FAINT_PAINT[id], before as never);
    restoreFilters();
    shown.clear();
    paints.clear();
  }

  /** Puts the hike's sources and layers on the map if they are not there; true if it did. */
  function ensureHikeLayers(): boolean {
    let added = false;
    for (const id of [HIKE_ROUTE_SOURCE, HIKE_OFF_SOURCE]) {
      if (map.getSource(id)) continue;
      map.addSource(id, { type: 'geojson', data: empty() });
      added = true;
    }
    if (!map.hasImage(ARROW_IMAGE)) map.addImage(ARROW_IMAGE, arrowImage());
    // Under the hiker's own dot, above everything else.
    const before = has('position-halo') ? 'position-halo' : undefined;
    for (const layer of hikeLayers()) {
      if (has(layer.id)) continue;
      map.addLayer(layer, before);
      added = true;
    }
    return added;
  }

  function setData(id: string, data: FeatureCollection<LineString>): void {
    (map.getSource(id) as { setData?(d: unknown): void } | undefined)?.setData?.(data);
  }

  function draw(s: HikeSession | null, here: [number, number] | null): void {
    // A free walk has no line: what it has walked is its crumbs.
    const { done, togo } = s?.plan.source === 'free'
      ? { done: s.crumbs.map((c): Position => [c.lon, c.lat]), togo: [] }
      : splitHike(s?.plan.coords ?? [], s?.progress ?? null);
    const line = (p: string, coordinates: Position[]) =>
      ({ type: 'Feature' as const, properties: { part: p }, geometry: { type: 'LineString' as const, coordinates } });
    setData(HIKE_ROUTE_SOURCE, {
      type: 'FeatureCollection',
      features: [...(done.length > 1 ? [line('done', done)] : []), ...(togo.length > 1 ? [line('togo', togo)] : [])]
    });
    const back = s?.progress?.off ? s.progress.toRoute : null;
    setData(HIKE_OFF_SOURCE, { type: 'FeatureCollection', features: back && here ? [line('off', [here, back.point])] : [] });
  }

  return {
    update(mode: MapMode, s: HikeSession | null, here: [number, number] | null): void {
      if (mode !== 'hiking') {
        restore();
        if (drawn) {
          setData(HIKE_ROUTE_SOURCE, empty());
          setData(HIKE_OFF_SOURCE, empty());
          drawn = null;
        }
        return;
      }
      hide();
      // A free walk keeps every landmark: its items are the whole region's.
      keepLandmarks(s?.plan.source === 'free' ? [] : (s?.items ?? []).map((i) => i.name));
      const added = ensureHikeLayers();
      // The position only matters while off the line; on it, a new fix alone does not redraw.
      const key = { progress: s?.progress ?? null, plan: s?.plan ?? null, here: s?.progress?.off ? here : null };
      if (added || !drawn || drawn.progress !== key.progress || drawn.plan !== key.plan || !same(drawn.here, key.here)) {
        draw(s, here);
        drawn = key;
      }
      if (s && framed !== s.hikeId) {
        const box = hikeBounds(s.plan.coords, here);
        if (box) {
          map.fitBounds(box, { padding: FRAME_PADDING, maxZoom: 16, animate: false });
          framed = s.hikeId;
        }
      }
    }
  };
}

/**
 * Wires hiking mode into MapView: on a mode change, a session change (progress, plan, landmarks),
 * the map's layers coming up again (`loaded`) and any style change ('styledata': a region switch or
 * a layer added later). No loop: each of these is an event.
 */
export function hikingLayersOn(host: MapHost, mode: () => MapMode): void {
  const modeNow = toStore(mode);
  const loadedNow = toStore(() => host.loaded);
  let m: MapMode = 'planning';
  let s: HikeSession | null = null;
  let loaded = false;
  let layers: ReturnType<typeof createHikingLayers> | null = null;
  let wired: MapLibreMap | null = null;
  let stopped = false;

  const here = (): [number, number] | null => {
    const fix = get(livePosition).fix;
    if (fix) return [fix.lon, fix.lat];
    const last = s?.crumbs.at(-1);
    return last ? [last.lon, last.lat] : null;
  };

  function run(): void {
    const map = host.map;
    if (stopped || !map || !loaded) return;
    if (wired !== map) {
      wired?.off('styledata', run);
      wired = map;
      layers = createHikingLayers(map);
      map.on('styledata', run);
    }
    try {
      layers!.update(m, s, here());
    } catch (e) {
      // A style mid-swap: the next 'styledata' or `loaded` puts it right.
      console.warn('hiking layers', e);
    }
  }

  const stops = [
    modeNow.subscribe((v) => { m = v; run(); }),
    loadedNow.subscribe((v) => { loaded = v; run(); }),
    hikeSession.subscribe((v) => { s = v; run(); })
  ];
  try {
    onDestroy(() => {
      stopped = true;
      stops.forEach((stop) => stop());
      wired?.off('styledata', run);
    });
  } catch {
    // Called outside a component (a test): nothing to tear down with.
  }
}
