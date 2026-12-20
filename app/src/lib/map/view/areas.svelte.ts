import { untrack } from 'svelte';
import { base } from '$app/paths';
import type { GeoJSONSource } from 'maplibre-gl';
import type { FeatureCollection, Polygon } from 'geojson';
import { areaAt } from '$lib/map/area-at';
import { setWashThreshold, WASH_LAYERS } from '$lib/map/area-layers';
import { areaBounds, areaFillPaint, areaLabelLayout, areaLinePaint, AREA_SOURCE, enteredFilter, washFilter } from '$lib/map/area-style';
import { REGION_FROM_ZOOM } from '$lib/map/backdrop';
import type { MapHost } from './host';

/** MapView's area props, read live: see MapView for what each one means. */
export interface AreaProps {
  readonly washes: string[];
  readonly washMaxZoom: number;
  readonly enteredArea: string | null;
  readonly hoveredArea: string | null;
  readonly areaColors: Record<string, string>;
  readonly areaNames: Record<string, string>;
  readonly fitArea: { id: string | null; nonce: number; maxZoom?: number } | null;
  readonly onareahover: (id: string | null, point: { x: number; y: number } | null) => void;
  readonly onviewarea: (areaId: string | null) => void;
  /** What the opening view frames, and what a fit to no area returns to. */
  openingBounds(): [[number, number], [number, number]] | null;
}

/** The hiking areas: their washes, hover, colours and names, and the fit to one. Call while MapView is being set up. */
export function areasOn(host: MapHost, view: AreaProps) {
  // The area shapes, once fetched. Null until then, and the fit effect waits
  // on it, so a fit asked for before the file lands still happens.
  let areaShapes = $state.raw<FeatureCollection<Polygon, { areaId: string; parent: string | null }> | null>(null);
  // The area under the pointer, which wins over the hoveredArea prop while it
  // is set: the thing the pointer is on is the thing that should light.
  let pointerArea = $state<string | null>(null);

  // The area shapes. Only the shapes: names and colours are page data and
  // arrive as props. Fetched once on load; a failure leaves the map without
  // washes, which is the same as the page asking for none.
  async function loadAreas(): Promise<void> {
    try {
      const res = await fetch(`${base}/data/areas.geojson`);
      if (!res.ok) throw new Error(`HTTP ${res.status} for area shapes`);
      const shapes = (await res.json()) as NonNullable<typeof areaShapes>;
      (host.map?.getSource(AREA_SOURCE) as GeoJSONSource | undefined)?.setData(shapes);
      areaShapes = shapes;
    } catch (err) {
      console.warn('MapView: could not load areas', err);
    }
  }

  // Which washes draw. Filter only, so it is cheap to run on every change.
  $effect(() => {
    const filter = washFilter(view.washes);
    if (!host.map || !host.loaded) return;
    for (const id of WASH_LAYERS) host.map.setFilter(id, filter);
    // The wash under the pointer may just have gone (a click went into it, or
    // a tap on a phone, where no mouseleave follows). Untracked: this must
    // run when the washes change, not whenever the pointer moves.
    untrack(dropPointerArea);
  });

  // The level's wash threshold: the layers' zoom range and their fade, from
  // the one value the page's `pastWashes` reads too.
  $effect(() => {
    const maxZoom = view.washMaxZoom;
    if (!host.map || !host.loaded) return;
    setWashThreshold(host.map, maxZoom);
    // A wash the pointer is on may just have passed its new threshold.
    if (host.map.getZoom() >= maxZoom) untrack(dropPointerArea);
  });

  $effect(() => {
    const filter = enteredFilter(view.enteredArea);
    if (!host.map || !host.loaded) return;
    host.map.setFilter('area-entered-fill', filter);
    host.map.setFilter('area-entered-line', filter);
  });

  // Colours and names arrive with areas.json on the page, possibly after the
  // map loaded.
  $effect(() => {
    const fill = areaFillPaint(view.areaColors)['fill-color'];
    const line = areaLinePaint(view.areaColors)['line-color'];
    const label = areaLabelLayout(view.areaNames)['text-field'];
    if (!host.map || !host.loaded) return;
    host.map.setPaintProperty('area-fill', 'fill-color', fill);
    host.map.setPaintProperty('area-line', 'line-color', line);
    host.map.setPaintProperty('area-entered-fill', 'fill-color', fill);
    host.map.setPaintProperty('area-entered-line', 'line-color', line);
    host.map.setLayoutProperty('area-label', 'text-field', label);
  });

  /** The pointer is no longer over a wash: lower it, and tell the page so its card goes. */
  function dropPointerArea(): void {
    if (pointerArea === null) return;
    pointerArea = null;
    view.onareahover(null, null);
  }

  // The area currently painted hovered. Plain, so writing it does not re-run
  // the effect that reads it.
  let paintedHover: string | null = null;

  // One hovered area at a time, from the pointer or from outside, so a panel
  // row and its wash always agree. Only a change touches feature-state.
  $effect(() => {
    const id = pointerArea ?? view.hoveredArea;
    if (!host.map || !host.loaded) return;
    if (id === paintedHover) return;
    if (paintedHover) host.map.setFeatureState({ source: AREA_SOURCE, id: paintedHover }, { hovered: false });
    if (id) host.map.setFeatureState({ source: AREA_SOURCE, id }, { hovered: true });
    paintedHover = id;
  });

  // The fit the camera has already made, by nonce. Plain and non-reactive for
  // the reason cameraFollowedId is: this effect re-runs whenever anything it
  // reads changes, and the camera must move once per request, never again on
  // a later run, or a hand-panned view snaps back to the area.
  let fittedNonce: number | null = null;

  /** fitBounds options with the request's cap; an explicit maxZoom: undefined makes MapLibre 6 frame on NaN. */
  const fitOptions = (padding: number, maxZoom: number | undefined) =>
    maxZoom === undefined ? { padding } : { padding, maxZoom };

  $effect(() => {
    const request = view.fitArea;
    const shapes = areaShapes;
    if (!host.map || !host.loaded || !request || !shapes) return;
    if (request.nonce === fittedNonce) return;
    fittedNonce = request.nonce;
    if (request.id === null) {
      // Back out to the whole region, but no further than where its own map begins: a
      // region wider than a phone fits below that, on the country view with none of it drawn.
      const bounds = view.openingBounds();
      if (!bounds) return;
      const options = fitOptions(48, request.maxZoom);
      const fit = host.map.cameraForBounds(bounds, options);
      if (fit?.zoom !== undefined && fit.zoom < REGION_FROM_ZOOM) host.map.easeTo({ center: fit.center, zoom: REGION_FROM_ZOOM });
      else host.map.fitBounds(bounds, options);
      return;
    }
    const feature = shapes.features.find((f) => f.properties.areaId === request.id);
    const bounds = feature ? areaBounds(feature.geometry) : null;
    if (bounds) host.map.fitBounds(bounds, fitOptions(32, request.maxZoom));
  });

  // The area last reported. Plain, so reading it never re-runs an effect.
  let viewArea: string | null = null;
  function reportViewArea(): void {
    if (!host.map || !areaShapes) return;
    const c = host.map.getCenter();
    const among = new Set(areaShapes.features.map((f) => f.properties.areaId));
    const id = areaAt([c.lng, c.lat], areaShapes, among);
    if (id === viewArea) return;
    viewArea = id;
    view.onviewarea(id);
  }
  // The shapes land after the first camera settles, so that view is reported when they do.
  $effect(() => {
    if (areaShapes && host.loaded) reportViewArea();
  });
  /**
   * An area's shape on screen, in map-container pixels and cut to the visible
   * map, or null when it is unknown or out of view. The page uses it to set a
   * card beside an area rather than over it.
   */
  function areaBox(id: string): { left: number; top: number; right: number; bottom: number } | null {
    const feature = areaShapes?.features.find((f) => f.properties.areaId === id);
    if (!host.map || !feature) return null;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const [lon, lat] of feature.geometry.coordinates[0] ?? []) {
      const p = host.map.project([lon, lat]);
      left = Math.min(left, p.x); right = Math.max(right, p.x);
      top = Math.min(top, p.y); bottom = Math.max(bottom, p.y);
    }
    const canvas = host.map.getCanvas();
    left = Math.max(0, left); top = Math.max(0, top);
    right = Math.min(canvas.clientWidth, right); bottom = Math.min(canvas.clientHeight, bottom);
    return left < right && top < bottom ? { left, top, right, bottom } : null;
  }

  return {
    loadAreas, dropPointerArea, reportViewArea, areaBox,
    /** The pointer is over this wash. */
    pointAt(id: string, point: { x: number; y: number }): void {
      pointerArea = id;
      view.onareahover(id, point);
    }
  };
}
