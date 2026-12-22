import type { Map as MapLibreMap } from 'maplibre-gl';
import { ROUTE_LINE_SOURCE } from './route-lines';
import { REGION_FROM_ZOOM } from './backdrop';
import {
  AREA_SOURCE, washFilter, enteredFilter, washFade,
  areaFillPaint, areaLinePaint, areaLabelLayout, areaLabelPaint,
  areaEnteredFillPaint, areaEnteredLinePaint,
  TRAIL_LAYERS, APPROX_DASH, trailFilter, trailLabelFilter, areaTrailPaint, areaTrailLabelLayout, areaTrailLabelPaint
} from './area-style';

/**
 * The area map's layers and pointer wiring, kept out of MapView so the area
 * work stays one module (spec: release 1's MapView merge stays small).
 * MapView keeps the props and effects and calls in here; nothing in this
 * module holds state of its own.
 */

/** The three wash layers, which share a filter, a zoom range and a fade. */
export const WASH_LAYERS = ['area-fill', 'area-line', 'area-label'] as const;

export interface AreaLayerOptions {
  washes: string[];
  enteredArea: string | null;
  areaColors: Record<string, string>;
  areaNames: Record<string, string>;
  /** The current level's wash threshold (area-style's washMaxZoom). */
  washMaxZoom: number;
  /** Each lined route's area colour, by route id (area-map's trailColors). */
  trailColors: Record<string, string>;
  trailNames: Record<string, string>;
}

/**
 * Adds the area source and every area layer. Call on load, after the pin
 * layers exist (the raster basemap's ceiling is the uncertainty circle).
 */
export function addAreaLayers(map: MapLibreMap, opts: AreaLayerOptions): void {
  // The area washes. Above the basemap, below every route line, pin and
  // cluster: a wash says "this part of the mountain", and must never sit
  // over the routes it groups. The route-line layers live in the base
  // style (style.ts), so they are the ceiling when present; the raster
  // basemap has none, and then the uncertainty circle, under every pin, is.
  map.addSource(AREA_SOURCE, {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    // Slug ids again: without promoteId the hovered state never matches.
    promoteId: 'areaId'
  });
  const areaCeiling = map.getLayer('route-line-casing') ? 'route-line-casing' : 'uncertainty';
  const washesNow = washFilter(opts.washes);
  map.addLayer(
    {
      id: 'area-fill',
      type: 'fill',
      source: AREA_SOURCE,
      // maxzoom as well as the opacity fade: a wash faded to 0 still
      // answers queries, so without it an invisible area took hovers and
      // clicks past the threshold (measured). Past maxzoom the layer is not
      // there. setWashThreshold moves both together per level.
      // From where a region's own map begins: below it the map is the country's, and a
      // region's areas were a heap of names in one corner of it.
      minzoom: REGION_FROM_ZOOM,
      maxzoom: opts.washMaxZoom,
      filter: washesNow,
      paint: areaFillPaint(opts.areaColors, opts.washMaxZoom)
    },
    areaCeiling
  );
  map.addLayer(
    {
      id: 'area-line',
      type: 'line',
      source: AREA_SOURCE,
      minzoom: REGION_FROM_ZOOM,
      maxzoom: opts.washMaxZoom,
      filter: washesNow,
      paint: areaLinePaint(opts.areaColors, opts.washMaxZoom)
    },
    areaCeiling
  );
  map.addLayer(
    {
      id: 'area-label',
      type: 'symbol',
      source: AREA_SOURCE,
      minzoom: REGION_FROM_ZOOM,
      maxzoom: opts.washMaxZoom,
      filter: washesNow,
      layout: areaLabelLayout(opts.areaNames),
      paint: areaLabelPaint(opts.washMaxZoom)
    },
    areaCeiling
  );
  // The entered area: faint and dashed, under its trails, and with no
  // handlers, so it never answers the pointer the way a wash does.
  map.addLayer(
    {
      id: 'area-entered-fill',
      type: 'fill',
      source: AREA_SOURCE,
      filter: enteredFilter(opts.enteredArea),
      paint: areaEnteredFillPaint(opts.areaColors)
    },
    areaCeiling
  );
  map.addLayer(
    {
      id: 'area-entered-line',
      type: 'line',
      source: AREA_SOURCE,
      filter: enteredFilter(opts.enteredArea),
      paint: areaEnteredLinePaint(opts.areaColors)
    },
    areaCeiling
  );

  // The route lines: every route's, whatever its source, drawn only when the
  // zoom, an entered area or "All routes, faintly" asks (area-map's
  // trailRouteIds and faintRouteIds). On the route-lines source, under every
  // route-line* layer, so a selected route's own line still draws over them.
  // The raster basemap has no route-lines source, and then no trails.
  if (map.getSource(ROUTE_LINE_SOURCE)) {
    for (const id of TRAIL_LAYERS) {
      const dashed = id.endsWith('-approx');
      map.addLayer(
        {
          id,
          type: 'line',
          source: ROUTE_LINE_SOURCE,
          filter: trailFilter([], dashed ? 'approximate' : 'mapped'),
          layout: { 'line-cap': dashed ? 'butt' : 'round', 'line-join': 'round' },
          paint: {
            ...areaTrailPaint(opts.trailColors, id.includes('-faint') ? 'faint' : 'quiet'),
            ...(dashed ? { 'line-dasharray': APPROX_DASH } : {})
          }
        },
        'route-line-casing'
      );
    }
    map.addLayer(
      {
        id: 'area-trail-label',
        type: 'symbol',
        source: ROUTE_LINE_SOURCE,
        filter: trailLabelFilter(null),
        layout: areaTrailLabelLayout(opts.trailNames),
        paint: areaTrailLabelPaint()
      },
      'route-line-casing'
    );
  }

  // The area names go on top of everything, the basemap's labels
  // included. Placed first, they win every collision: a peak or place
  // label that would sit on an area's name (Hout Bay's, Simon's Town's,
  // "Table Mountain (Maclear's beacon)") gives way instead of printing
  // over it. Measured as a jumble of two names in one spot before this.
  // Nothing route-shaped is drawn while they are: the washes fade out at
  // the level's threshold, which is where pins and lines begin to show.
  map.moveLayer('area-label');
  // Except the cluster counts, which go above the names. Symbols are placed
  // top layer first, so a count placed first takes its spot (padded out to
  // its disc), and a name's variable anchor then steps it beside the disc
  // instead of on it (area-style's areaLabelLayout). Drawn above too, so
  // where no anchor clears, the count still wins on its own disc.
  if (map.getLayer('pins-cluster-count')) map.moveLayer('pins-cluster-count');
}

/**
 * Moves the wash layers to a level's threshold: their zoom range, so a wash
 * past it is not there to answer the pointer, and their fade, so it is at
 * full strength until half a level below it. One value for both, the same
 * one the page's `pastWashes` reads.
 */
export function setWashThreshold(map: MapLibreMap, maxZoom: number): void {
  const fade = washFade(maxZoom);
  for (const id of WASH_LAYERS) map.setLayerZoomRange(id, REGION_FROM_ZOOM, maxZoom);
  map.setPaintProperty('area-fill', 'fill-opacity', fade['fill-opacity']);
  map.setPaintProperty('area-line', 'line-opacity', fade['line-opacity']);
  map.setPaintProperty('area-label', 'text-opacity', fade['text-opacity']);
}

/**
 * What owns the pointer over a trail: a pin or cluster, and an open multi-day hike's day lines and
 * marks and, under the purpose, every hike's whole line (multi-day-layer.ts), which draw over the
 * network routes sharing their ground.
 */
export const POINTER_OWNERS = ['pins', 'pins-cluster', 'hike-day-line', 'hike-warning', 'hike-night', 'hike-waypoint', 'hike-all-line'];

/**
 * The order kinds rank in when nothing else tells them apart (tap-pick's rankHits), top first, as they
 * are drawn: a trip's marked spot, an open hike's marks (night over warning over waypoint), an Explore
 * place (drawn over every route layer), the hike's day line, a pin or cluster, then a base-map landmark,
 * which the base style draws under every pin, and last a listed hike's whole line, which yields to
 * anything on it. The pointer owners are layer ids; 'trip-waypoint', 'explore-place' and 'landmark'
 * stand for their layers.
 */
export const TAP_ORDER = [
  'trip-waypoint', 'hike-night', 'hike-warning', 'hike-waypoint', 'explore-place', 'hike-day-line', 'pins', 'pins-cluster',
  'landmark', 'hike-all-line'
];

/**
 * Makes a tap's decision once however many handlers ask: every click handler that fires for one tap
 * (the map's own, and each layer's under it: up to about 25) asks who answers, and each asking ran some
 * twenty rendered-feature queries. Each handler gets its own event object, but all of them carry the one
 * DOM event, so the answer is kept against that; a call with none behind it is decided afresh.
 */
export function oncePerTap<R>(decide: (p: { x: number; y: number }) => R): (e: TapEvent) => R {
  const decided = new WeakMap<object, R>();
  return (e) => {
    const key = e.originalEvent;
    if (!key) return decide(e.point);
    if (decided.has(key)) return decided.get(key)!;
    const r = decide(e.point);
    decided.set(key, r);
    return r;
  };
}

/** True when something that owns the pointer over a trail is drawn at this point. */
export function onDot(map: MapLibreMap, point: { x: number; y: number }): boolean {
  const layers = POINTER_OWNERS.filter((l) => map.getLayer(l));
  return layers.length > 0 && map.queryRenderedFeatures([point.x, point.y], { layers }).length > 0;
}

/** A tap as a click handler sees it: where it is, and the DOM event behind it. */
export interface TapEvent {
  point: { x: number; y: number };
  originalEvent?: object;
}

export interface AreaEventCallbacks {
  /** The pointer is over this wash, at this point. */
  onAreaMove: (id: string, point: { x: number; y: number }) => void;
  /** The pointer left the washes, or a zoom took them away from under it. */
  onAreaLeave: () => void;
  /** A wash clicked where nothing else answers the tap. */
  onAreaClick: (id: string) => void;
  /** The pointer is over this trail, and no dot sits over it there. */
  onTrailMove: (id: string) => void;
  onTrailLeave: () => void;
  /** The route tapped, where, and every drawn route under the tap (shared paths). */
  onTrailClick: (id: string, at: [number, number], under: string[]) => void;
  /** A click on the map that hit no wash, pin, cluster or trail. */
  onBlankClick: () => void;
  onZoom: (z: number) => void;
  /** The current level's wash threshold, read when a zoom ends. */
  washMaxZoom: () => number;
  /**
   * True when the tap's decision (MapView's takerAt) opens a route drawn by this trail layer under the
   * finger (tap-pick's trailAnswers): that layer's handler answers it, with the leg's card. Asked on
   * click only: hover keeps to the cheap onDot.
   */
  trailTakes: (e: TapEvent, layer: string) => boolean;
  /**
   * True when the tap's decision is anything but nothing: a wash under it then stays quiet. Only what
   * is under the finger can take a wash tap (tap-gather's decideAt, R21).
   */
  taken: (e: TapEvent) => boolean;
}

/** Wires the washes' and trails' pointer events. Call once, after addAreaLayers. */
export function wireAreaEvents(map: MapLibreMap, cb: AreaEventCallbacks): void {
  if (map.getLayer('area-trails')) {
    // As the pins do: hover is the selection store's hover, click selects.
    // mousemove rather than mouseenter, because trails touch and cross:
    // sliding from one onto another never leaves the layer, so mouseenter
    // would keep the first one lifted. The caller passes on only a change.
    for (const layer of TRAIL_LAYERS) {
      map.on('mousemove', layer, (e) => {
        // A dot over a trail owns the pointer, as it takes the tap there (tap-pick's
        // point targets first), or hover would lift trail A while a click opens dot B.
        if (onDot(map, e.point)) return;
        const id = e.features?.[0]?.properties?.routeId;
        if (typeof id !== 'string') return;
        map.getCanvas().style.cursor = 'pointer';
        cb.onTrailMove(id);
      });
      map.on('mouseleave', layer, () => {
        map.getCanvas().style.cursor = '';
        cb.onTrailLeave();
      });
      map.on('click', layer, (e) => {
        // Only where the tap's one decision is this line's route: anything else is answered once, elsewhere.
        if (!cb.trailTakes(e, layer)) return;
        // Every route under the finger, this layer's first: the faint and full-strength pairs each
        // hold only their own, and a shared leg's card names them all.
        const all = map.queryRenderedFeatures(e.point, { layers: TRAIL_LAYERS.filter((l) => map.getLayer(l)) });
        const under = [...new Set([...(e.features ?? []), ...all].map((f) => f.properties?.routeId).filter((x): x is string => typeof x === 'string'))];
        if (under.length) cb.onTrailClick(under[0], [e.lngLat.lng, e.lngLat.lat], under);
      });
    }
  }

  map.on('mousemove', 'area-fill', (e) => {
    const id = e.features?.[0]?.properties?.areaId;
    if (typeof id !== 'string') return;
    map.getCanvas().style.cursor = 'pointer';
    cb.onAreaMove(id, { x: e.point.x, y: e.point.y });
  });
  map.on('mouseleave', 'area-fill', () => {
    map.getCanvas().style.cursor = '';
    cb.onAreaLeave();
  });
  map.on('click', 'area-fill', (e) => {
    // A trail, pin, mark, landmark or name under the finger takes the tap (a place's fill, or
    // anything only near, does not: tap-gather's decideAt); going into the area as well would answer
    // one tap twice.
    if (cb.taken(e)) return;
    const id = e.features?.[0]?.properties?.areaId;
    if (typeof id === 'string') cb.onAreaClick(id);
  });
  map.on('zoomend', () => {
    const z = map.getZoom();
    // Past the washes' maxzoom the layer is gone, so no mouseleave will
    // ever come for the area the pointer was on: a wheel zoom from inside
    // a wash would leave it raised, and its card up, for good.
    if (z >= cb.washMaxZoom()) cb.onAreaLeave();
    cb.onZoom(z);
  });
  map.on('click', (e) => {
    const layers = ['area-fill', ...POINTER_OWNERS, ...TRAIL_LAYERS].filter((l) => map.getLayer(l));
    if (map.queryRenderedFeatures(e.point, { layers }).length === 0) cb.onBlankClick();
  });
}
