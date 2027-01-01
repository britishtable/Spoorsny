<script module lang="ts">
  /** How many of these maps are on the page: they read their tiles by one protocol, which the last to go takes away. */
  let mapsOpen = 0;
</script>

<script lang="ts">
  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { base } from '$app/paths';
  // maplibre-gl v6 has no default export — import the protocol helpers by name.
  import {
    addProtocol,
    removeProtocol,
    setWorkerUrl,
    Map as MapLibreMap,
    Marker
  } from 'maplibre-gl';
  import { FoldedCredit } from '$lib/map/credit';
  import { createTileProtocol } from '$lib/map/tiles';
  import { loadRouteLines } from '$lib/map/route-lines-data';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import { buildStyle, SHIPPED_BASEMAP } from '$lib/map/style';
  import { regionAt } from '$lib/map/region';
  import {
    ROUTE_LINE_SOURCE, routeLineFilter, activeSegmentFilter, lineBounds,
    ARROW_IMAGE, arrowImage, routeLinePaint, routeLineCasingPaint
  } from '$lib/map/route-lines';
  import { chosenLinePaint } from '$lib/tracks/layer';
  import { PHOTO_PINS_SOURCE, PHOTO_PIN_LAYERS, photoPinLayers } from '$lib/photos/layer';
  import { uncertaintyPaint, uncertaintyBounds, uncertaintyRadiusExpression } from '$lib/map/pins';
  import { pointAtDistance, type Point3 } from '$lib/map/profile';
  import type { Coords } from '$lib/data/types';
  import { selection } from '$lib/map/selection';
  import { CATEGORY_COLOURS } from '$lib/reports/labels';
  import type { PublicReport } from '$lib/reports/types';

  let {
    coords,
    title,
    /** Metres. Set for an `area-approx` position only; see pins.ts. */
    accuracyM = null,
    /** The route this map is for, and whether Phase 4d could draw its line. */
    routeId,
    hasLine = false,
    /** Metres along the drawn line to mark, or null. Driven by the profile. */
    scrubDistanceM = null,
    /**
     * The route's own drawn line — the SAME plan the caller resolved for
     * everything else on the page (profile, stats). Passed in rather than
     * fetched and selected here: a second selection of "which plan" next
     * to the page's would only need to be re-aligned with it, not made
     * impossible to disagree with. Defaults to empty for callers with no line.
     */
    lineCoords = [],
    /**
     * When set, the map is in pick mode: a tap calls this with [lon, lat]. The tap marks nothing
     * itself: the caller may refuse the point, and shows what it kept through `spot`.
     */
    onpick = undefined,
    /** A spot to keep marked (the report's chosen point), or null. The only owner of that marker. */
    spot = null,
    /** Public, active reports to pin. Never pass held or unsent ones: a pin is public. */
    reports = [],
    /** Called with a report's id when its pin is tapped (outside pick mode). */
    onreport = undefined,
    /** Where the hiker is, with the fix's own accuracy in metres, or null. */
    position = null,
    /**
     * A walk's own lines in place of a route's pin: a track's runs (each drawn on its own, never
     * joined) over its plan's line. The map frames them, and says no position: it is a walk's map.
     */
    lines = null,
    /** Photos to mark, each at [lon, lat]: white dots ringed in the line's colour, as the main map draws them. */
    pins = undefined,
    /** Called with a photo's id when its dot is tapped (outside pick mode). */
    onpin = undefined,
    /**
     * Two handles on a walk's line, where it starts and where it ends. With them the walk in `lines` is drawn again as it
     * changes. Screen readers pass them over: the caller has sliders for the same.
     */
    handles = undefined,
    /** Called with where a handle was dropped. Where it goes then is the caller's to say, in `handles`. */
    onhandle = undefined
  }: {
    coords: Coords;
    title: string;
    accuracyM?: number | null;
    routeId: string;
    hasLine?: boolean;
    scrubDistanceM?: number | null;
    lineCoords?: Point3[];
    onpick?: (p: [number, number]) => void;
    spot?: [number, number] | null;
    reports?: PublicReport[];
    onreport?: (id: string) => void;
    position?: { lon: number; lat: number; accuracy: number } | null;
    /** `route`: one line, or several with the gaps between them left open. */
    lines?: { track: [number, number][][]; route: [number, number][] | [number, number][][] | null } | null;
    pins?: { id: string; at: [number, number] }[];
    onpin?: (id: string) => void;
    handles?: { id: 'start' | 'end'; at: [number, number] }[];
    onhandle?: (id: 'start' | 'end', at: [number, number]) => void;
  } = $props();
  let container: HTMLDivElement;
  let map: MapLibreMap | undefined;
  let counted = false;
  let mapLoaded = $state(false);
  let pickMarker: Marker | undefined;
  let ready = $state(false);
  /** The style has loaded and the report pins' source exists. */
  let pinsReady = $state(false);
  /** The walk's own lines are on the map. */
  let walkReady = $state(false);

  const POSITION = 'position';
  const HERE = '#1d4ed8';
  const REPORTS = 'reports';
  /** How far from a pin's centre, in px, a tap still counts as on it: a fingertip, not a pixel. */
  const PIN_SLOP = 14;

  $effect(() => {
    const list = reports;
    if (!pinsReady || !map) return;
    const source = map.getSource(REPORTS) as import('maplibre-gl').GeoJSONSource | undefined;
    source?.setData({
      type: 'FeatureCollection',
      features: list.flatMap((r) => r.position
        ? [{
            type: 'Feature' as const,
            geometry: { type: 'Point' as const, coordinates: [r.position.lon, r.position.lat] },
            properties: { id: r.id, colour: CATEGORY_COLOURS[r.category] }
          }]
        : [])
    });
  });

  // Outside pick mode, a tap on a pin opens that report in the list. Same reason as pick mode
  // for listening on the container: the map is non-interactive and raises no clicks itself.
  $effect(() => {
    const open = onreport;
    if (!open || onpick || !container) return;
    const el = container;
    const tap = (e: MouseEvent) => {
      if (!map || !pinsReady) return;
      if ((e.target as Element | null)?.closest?.('.maplibregl-ctrl')) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = map.queryRenderedFeatures(
        [[x - PIN_SLOP, y - PIN_SLOP], [x + PIN_SLOP, y + PIN_SLOP]],
        { layers: [REPORTS] }
      );
      const id = hit[0]?.properties?.id;
      if (typeof id === 'string') open(id);
    };
    el.addEventListener('click', tap);
    return () => el.removeEventListener('click', tap);
  });

  // The photo dots follow the list given: a photo taken away loses its dot.
  $effect(() => {
    const list = pins;
    if (!pinsReady || !map || !list) return;
    const source = map.getSource(PHOTO_PINS_SOURCE) as import('maplibre-gl').GeoJSONSource | undefined;
    source?.setData({
      type: 'FeatureCollection',
      features: list.map((p) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: p.at },
        properties: { id: p.id }
      }))
    });
  });

  // A tap on a photo's dot, read off the container for the reason the report pins are.
  $effect(() => {
    const open = onpin;
    if (!open || onpick || !pins || !container) return;
    const el = container;
    const tap = (e: MouseEvent) => {
      if (!map || !pinsReady) return;
      if ((e.target as Element | null)?.closest?.('.maplibregl-ctrl')) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = map.queryRenderedFeatures(
        [[x - PIN_SLOP, y - PIN_SLOP], [x + PIN_SLOP, y + PIN_SLOP]],
        { layers: [PHOTO_PIN_LAYERS[1]] }
      );
      const id = hit[0]?.properties?.id;
      if (typeof id === 'string') open(id);
    };
    el.addEventListener('click', tap);
    return () => el.removeEventListener('click', tap);
  });

  const walkData = (track: [number, number][][]) => ({
    type: 'Feature' as const, geometry: { type: 'MultiLineString' as const, coordinates: track }, properties: {}
  });
  $effect(() => {
    const track = lines?.track;
    if (!handles || !walkReady || !map || !track) return;
    (map.getSource('summary-track') as import('maplibre-gl').GeoJSONSource | undefined)?.setData(walkData(track));
  });

  const knobs: Partial<Record<'start' | 'end', Marker>> = {};
  /** The handle under a finger, which goes with the finger until it is dropped. */
  let dragging: 'start' | 'end' | null = null;
  const handleAt = (id: 'start' | 'end') => handles?.find((h) => h.id === id)?.at;
  function placeKnob(id: 'start' | 'end'): void {
    const at = handleAt(id);
    if (at && map && dragging !== id) try {
      // The start hangs to the left of its point and the end to the right, so that on a walk that ends where it began both can be taken hold of.
      if (knobs[id]) knobs[id].setLngLat(at);
      else knobs[id] = new Marker({ element: knob(id), anchor: id === 'start' ? 'right' : 'left' }).setLngLat(at).addTo(map);
    } catch (err) {
      console.warn('LocatorMap: could not add a handle', err);
    }
  }
  $effect(() => {
    if (!handles || !ready) return;
    for (const h of handles) placeKnob(h.id);
  });
  /** A handle, 44 px to a finger: waymark yellow ringed in ink for the start, ink with a yellow core for the end, its tip on the line. */
  function knob(id: 'start' | 'end'): HTMLElement {
    const el = document.createElement('div');
    el.dataset.handle = id;
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, { width: '44px', height: '44px', cursor: 'grab' });
    // The map's own class for a marker leaves this to the page, which would scroll with it.
    el.style.setProperty('touch-action', 'none');
    el.innerHTML =
      `<svg width="44" height="44" viewBox="0 0 44 44"${id === 'end' ? ' style="transform: scaleX(-1)"' : ''}>` +
      '<path d="M43 22 31.5 31.5a14 14 0 1 1 0-19Z" stroke-linejoin="round" stroke="var(--ks-surface)" stroke-width="5" fill="none"/>' +
      `<path d="M43 22 31.5 31.5a14 14 0 1 1 0-19Z" stroke-linejoin="round" stroke="var(--ks-ink)" stroke-width="2.2" fill="var(${id === 'start' ? '--ks-mark' : '--ks-ink'})"/>` +
      `<circle cx="21" cy="22" r="5" fill="var(${id === 'start' ? '--ks-ink' : '--ks-mark'})"/></svg>`;
    // The map takes no drags of its own, nor of its markers: the finger is followed here.
    let off: [number, number] | null = null;
    let by: number | undefined;
    let to: [number, number] | null = null;
    const px = (e: PointerEvent): [number, number] => {
      const box = container.getBoundingClientRect();
      return [e.clientX - box.left, e.clientY - box.top];
    };
    el.addEventListener('pointerdown', (e) => {
      const at = handleAt(id);
      if (dragging || e.button > 0 || !map || !at) return;
      e.preventDefault();
      const [[x, y], tip] = [px(e), map.project(at)];
      [dragging, off, to, by] = [id, [tip.x - x, tip.y - y], null, e.pointerId];
      try { el.setPointerCapture?.(e.pointerId); } catch { /* the finger is gone already */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (dragging !== id || e.pointerId !== by || !off || !map) return;
      const [x, y] = px(e);
      const { lng, lat } = map.unproject([x + off[0], y + off[1]]);
      to = [lng, lat];
      knobs[id]?.setLngLat(to);
    });
    const end = (drop: boolean) => (e: PointerEvent) => {
      if (dragging !== id || e.pointerId !== by) return;
      const at = to;
      [dragging, off, to] = [null, null, null];
      if (drop && at) onhandle?.(id, at);
      // On the line again, also where it was given no other place.
      void tick().then(() => placeKnob(id));
    };
    el.addEventListener('pointerup', end(true));
    el.addEventListener('pointercancel', end(false));
    return el;
  }

  function markSpot(p: [number, number] | null): void {
    try { pickMarker?.remove(); } catch { /* never painted */ }
    pickMarker = undefined;
    if (!p || !map) return;
    try {
      pickMarker = new Marker({ color: '#3f2d1d' }).setLngLat(p).addTo(map);
    } catch (err) {
      console.warn('LocatorMap: could not add spot marker', err);
    }
  }
  // The chosen spot stays marked after the pick ends, until the caller clears it.
  $effect(() => {
    const p = spot;
    if (!ready) return;
    markSpot(p);
  });

  // Pick mode. The map is non-interactive (so it cannot hijack page scroll), which also means it
  // raises no click events of its own; a plain DOM click on the container is unprojected instead.
  $effect(() => {
    const pick = onpick;
    if (!pick || !container) return;
    const el = container;
    const tap = (e: MouseEvent) => {
      if (!map) return;
      // Map controls and markers are not the spot being picked.
      if ((e.target as Element | null)?.closest?.('.maplibregl-ctrl, .maplibregl-marker')) return;
      const rect = el.getBoundingClientRect();
      const { lng, lat } = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
      pick([lng, lat]);
    };
    el.addEventListener('click', tap);
    el.classList.add('picking');
    return () => {
      el.removeEventListener('click', tap);
      el.classList.remove('picking');
    };
  });

  $effect(() => {
    const at = scrubDistanceM;
    // Read on mapLoaded too: a scrub made before the scrub source existed is drawn once it does.
    if (!mapLoaded || !map || !lineCoords.length) return;
    const source = map.getSource('scrub') as import('maplibre-gl').GeoJSONSource | undefined;
    if (!source) return;
    source.setData(
      at === null
        ? { type: 'FeatureCollection', features: [] }
        : {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: pointAtDistance(lineCoords, at) },
            properties: {}
          }
    );
  });

  $effect(() => {
    const p = position;
    if (!pinsReady || !map) return;
    const source = map.getSource(POSITION) as import('maplibre-gl').GeoJSONSource | undefined;
    source?.setData({
      type: 'FeatureCollection',
      features: p
        ? [{
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
            // The name the shared metres-to-pixels radius expression reads.
            properties: { coordsAccuracyM: p.accuracy }
          }]
        : []
    });
  });

  // Brings the dot into view when it appears and whenever it walks off the map, which cannot be
  // panned to find it. Within the view the map stays still: it does not follow. It never moves
  // during a pick, where it would change the ground under a finger; it catches up after.
  let framedDot = false;
  $effect(() => {
    const p = position;
    if (!p) framedDot = false;
    if (!p || !pinsReady || onpick) return;
    if (framedDot && inView(p)) return;
    framedDot = true;
    untrack(() => frame(Math.max(13, coords.zoom)));
  });

  /** Whole dot on the map, not cut by its edge. A map with no size yet cannot tell, and says yes. */
  const EDGE_PX = 12;
  function inView(p: { lon: number; lat: number }): boolean {
    const w = container?.clientWidth ?? 0;
    const h = container?.clientHeight ?? 0;
    if (!map || !w || !h) return true;
    const { x, y } = map.project([p.lon, p.lat]);
    return x >= EDGE_PX && x <= w - EDGE_PX && y >= EDGE_PX && y <= h - EDGE_PX;
  }

  /** Frames the route (its line, else its circle, else its pin), and the dot when there is one. */
  function frame(maxZoom: number): void {
    if (!map) return;
    const bounds =
      (hasLine && lineCoords.length ? lineBounds({ type: 'LineString', coordinates: lineCoords }) : null) ??
      (accuracyM
        ? uncertaintyBounds(coords.lon, coords.lat, accuracyM)
        : ([[coords.lon, coords.lat], [coords.lon, coords.lat]] as [[number, number], [number, number]]));
    if (!position) {
      map.fitBounds(bounds, { padding: 24, maxZoom });
      return;
    }
    const [[w, s], [e, n]] = bounds;
    map.fitBounds(
      [
        [Math.min(w, position.lon), Math.min(s, position.lat)],
        [Math.max(e, position.lon), Math.max(n, position.lat)]
      ],
      { padding: 24, maxZoom }
    );
  }

  // Frames the SAME line the profile plots and the scrub marker rides,
  // whenever it arrives -- the page resolves it asynchronously, so this
  // fires once mapLoaded flips true and again if lineCoords itself changes.
  $effect(() => {
    if (!mapLoaded || !map || !hasLine || !lineCoords.length) return;
    untrack(() => frame(15));
  });

  // Lights the plan the reader has chosen on the picker beside this map,
  // dimming the unchosen alternatives -- the same emphasis the home map gives
  // a selection, applied here to the picker's choice instead. The route page
  // publishes `planSegmentIds` itself (see +page.svelte's setPlanSegments
  // effect); this map only reads it, so it always reflects THIS route's plan,
  // never a stale selection left over from the previous page.
  $effect(() => {
    const ids = $selection.planSegmentIds;
    if (!mapLoaded || !map) return;
    map.setFilter('route-line-active', activeSegmentFilter(ids));
  });

  onMount(() => {
    // See MapView.svelte: maplibre-gl's worker script resolves relative to
    // the bundled chunk's own URL, not its package directory, so it 404s
    // after a Vite build unless pointed at the copy in static/ explicitly.
    setWorkerUrl(`${base}/maplibre/maplibre-gl-worker.mjs`);

    const protocol = createTileProtocol();
    addProtocol('pmtiles', protocol.tile);
    mapsOpen++;
    counted = true;
    map = new MapLibreMap({
      container,
      // The route's own region: a Hex route on Cape Town's tiles is a blank map.
      style: buildStyle(SHIPPED_BASEMAP, base, regionAt(coords)),
      center: [coords.lon, coords.lat],
      // Clamp to at least z13: the shared style's `paths` layer (the
      // footpath itself) has minzoom 12, and a couple of routes carry
      // coords.zoom as low as 11. Below the paths layer's minzoom, a locator
      // map shows a route pin with no trail under it -- useless for its one
      // job of showing where the hike actually goes.
      zoom: Math.max(13, coords.zoom),
      // Non-interactive: a scrollable map inside an article hijacks page scroll.
      interactive: false,
      attributionControl: false
    });
    map.addControl(new FoldedCredit());
    ready = true;

    // Test-only hook, mirroring MapView's: WebGL pixels are not queryable from
    // Playwright, so an e2e asserting the line renders has no other way in.
    (container as HTMLDivElement & { __maplibreMap?: MapLibreMap }).__maplibreMap = map;

    // The route's own line, on the page where the description that produced it
    // is actually read. Same source, same layers, same style as the main map,
    // so the two cannot disagree about what a route line looks like.
    if (hasLine) {
      map.on('load', async () => {
        if (!map) return;
        try {
          // The page fetched it already: the same copy, not a second 2.5 MB download and parse.
          const collection = await loadRouteLines();
          const source = map.getSource(ROUTE_LINE_SOURCE) as
            | import('maplibre-gl').GeoJSONSource
            | undefined;
          source?.setData(collection);
          // The style names the image; the map has to be given it.
          if (!map.hasImage(ARROW_IMAGE)) map.addImage(ARROW_IMAGE, arrowImage());
          map.setFilter('route-line-arrows', routeLineFilter(routeId));
          map.setFilter('route-line-casing', routeLineFilter(routeId));
          map.setFilter('route-line', routeLineFilter(routeId));
          // route-line-active's filter is set by the $effect above, driven by
          // $selection.planSegmentIds -- not here, so it stays correct as the
          // reader changes the plan without needing a re-fetch.
          // Framing the line rather than the clamped centre: a locator map's
          // one job is showing where the hike goes, and now it can show all of
          // it. Which plan to frame is the caller's call (the `lineCoords`
          // prop) -- see the $effect above -- not a second lookup here.
          map.addSource('scrub', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] }
          });
          map.addLayer({
            id: 'scrub',
            type: 'circle',
            source: 'scrub',
            paint: {
              'circle-radius': 6,
              'circle-color': '#3f2d1d',
              'circle-stroke-color': '#f4f1ea',
              'circle-stroke-width': 2
            }
          });
          mapLoaded = true;
        } catch (err) {
          console.warn('LocatorMap: could not load route lines', err);
        }
      });
    }

    if (lines) {
      const { route } = lines;
      const runs = (r: NonNullable<typeof route>): r is [number, number][][] => Array.isArray(r[0]?.[0]);
      // A loop, as a whole recording has more points than a call takes arguments.
      let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [lon, lat] of [...lines.track.flat(), ...(!route ? [] : runs(route) ? route.flat() : route)]) {
        [w, s, e, n] = [Math.min(w, lon), Math.min(s, lat), Math.max(e, lon), Math.max(n, lat)];
      }
      // Room for a handle beside its point.
      if (w <= e) map.fitBounds([[w, s], [e, n]], { padding: handles ? 50 : 24, maxZoom: 15 });
      const walk = lines;
      map.on('load', () => {
        if (!map) return;
        try {
          const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
          // The plan in a route's colours, the walk over it as the main map draws the hike chosen.
          map.addSource('summary-route', {
            type: 'geojson',
            data: { type: 'Feature', geometry: route && runs(route) ? { type: 'MultiLineString', coordinates: route } : { type: 'LineString', coordinates: route ?? [] }, properties: {} }
          });
          map.addLayer({ id: 'summary-route-casing', type: 'line', source: 'summary-route', layout: round, paint: routeLineCasingPaint() });
          map.addLayer({ id: 'summary-route', type: 'line', source: 'summary-route', layout: round, paint: routeLinePaint() });
          const { casing, line } = chosenLinePaint();
          map.addSource('summary-track', {
            type: 'geojson',
            data: walkData(walk.track)
          });
          map.addLayer({ id: 'summary-track-casing', type: 'line', source: 'summary-track', layout: round, paint: casing });
          map.addLayer({ id: 'summary-track', type: 'line', source: 'summary-track', layout: round, paint: line });
          walkReady = true;
        } catch (err) {
          console.warn('LocatorMap: could not draw the walk', err);
        }
      });
    }

    if (accuracyM) {
      // Frame the whole circle rather than the clamped zoom above. Centring at
      // z13 on a position known to kilometres puts the pin in the middle of a
      // view narrower than its own error, which asserts exactly the precision
      // the coordinate does not have. The same treatment MapView gives a
      // selected approximate route.
      map.fitBounds(uncertaintyBounds(coords.lon, coords.lat, accuracyM), { padding: 24 });
      map.on('load', () => {
        if (!map) return;
        map.addSource('uncertainty', {
          type: 'geojson',
          data: {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [coords.lon, coords.lat] },
            // The paint expression reads the radius off the feature, exactly as
            // it does on the main map, so both maps size the circle identically.
            properties: { coordsAccuracyM: accuracyM }
          }
        });
        map.addLayer({
          id: 'uncertainty',
          type: 'circle',
          source: 'uncertainty',
          paint: uncertaintyPaint()
        });
      });
    }

    // Report pins, on every locator map with a position: reports don't need a drawn line. Added
    // on load after the style's layers and the uncertainty circle (registered above), so the
    // pins sit on top of the route line and the circle.
    map.on('load', () => {
      if (!map) return;
      try {
        map.addSource(REPORTS, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({
          id: REPORTS,
          type: 'circle',
          source: REPORTS,
          paint: {
            'circle-radius': 7,
            'circle-color': ['get', 'colour'],
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 2
          }
        });
        // Photo dots, where the caller has photos: at any zoom, since a long walk is framed from far out.
        if (untrack(() => pins)) {
          map.addSource(PHOTO_PINS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          for (const layer of photoPinLayers()) {
            const { minzoom: _far, ...rest } = layer as import('maplibre-gl').CircleLayerSpecification;
            map.addLayer(rest as import('maplibre-gl').CircleLayerSpecification);
          }
        }
        // The hiker, above everything: a halo of the fix's real size on the ground, and a
        // white-cored bull's-eye, since a plain blue dot is what a water report looks like.
        map.addSource(POSITION, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({
          id: 'position-halo',
          type: 'circle',
          source: POSITION,
          paint: {
            'circle-radius': uncertaintyRadiusExpression(),
            'circle-color': HERE,
            'circle-opacity': 0.15,
            'circle-stroke-color': HERE,
            'circle-stroke-width': 1,
            'circle-stroke-opacity': 0.6
          }
        });
        map.addLayer({
          id: POSITION,
          type: 'circle',
          source: POSITION,
          paint: { 'circle-radius': 9, 'circle-color': HERE, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 }
        });
        map.addLayer({
          id: 'position-core',
          type: 'circle',
          source: POSITION,
          paint: { 'circle-radius': 3.5, 'circle-color': '#ffffff' }
        });
        pinsReady = true;
      } catch (err) {
        console.warn('LocatorMap: could not add report pins', err);
      }
    });

    // A walk's map has its lines, and no pin: the walk is not one place.
    if (!lines) try {
      // Marker.addTo() projects the coordinate immediately. If WebGL2 never
      // initialized (e.g. no GPU context, as under jsdom in unit tests), the
      // map has no painter/transform to project onto and this throws — the
      // same root cause map.remove() guards against below.
      new Marker({ element: routePin(), anchor: 'bottom' }).setLngLat([coords.lon, coords.lat]).addTo(map);
    } catch (err) {
      // jsdom has no WebGL2, so projecting a marker throws there. Log it:
      // in a real browser this would mean a genuine failure worth seeing.
      console.warn('LocatorMap: could not add marker', err);
    }
  });

  /**
   * The route's one pin: waymark yellow with a dark outline. Green sank into the forest and fynbos
   * fills; yellow edged in ink reads over every fill and over satellite.
   */
  function routePin(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'route-pin';
    el.innerHTML =
      '<svg width="28" height="38" viewBox="0 0 28 38" aria-hidden="true">' +
      '<path d="M14 1.5C7.1 1.5 1.5 7 1.5 13.8c0 9.2 12.5 22.4 12.5 22.4s12.5-13.2 12.5-22.4C26.5 7 20.9 1.5 14 1.5Z"' +
      ' fill="var(--ks-mark)" stroke="var(--ks-ink)" stroke-width="2.2" stroke-linejoin="round"/>' +
      '<circle cx="14" cy="13.8" r="4.2" fill="var(--ks-ink)"/></svg>';
    return el;
  }

  onDestroy(() => {
    // If WebGL2 never initialized (e.g. no GPU context, as under jsdom in unit
    // tests), maplibre-gl leaves `painter` unset and `remove()` throws instead
    // of no-op'ing. Swallow that so teardown of a never-painted map is silent.
    try {
      map?.remove();
    } catch {
      /* map never finished initializing; nothing to remove */
    }
    if (counted && --mapsOpen === 0) removeProtocol('pmtiles');
  });

  let positionText = $derived(
    accuracyM ? `${coords.lat.toFixed(2)}, ${coords.lon.toFixed(2)}` : `${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)}`
  );
  // A universal maps link: the phone hands it to its maps app, a computer opens it in the browser.
  let mapsHref = $derived(`https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lon}`);
  let copied = $state(false);
  async function copyPosition(): Promise<void> {
    try {
      await navigator.clipboard.writeText(positionText);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      /* no clipboard here: the position is still on screen to read */
    }
  }
</script>

<figure class="locator-figure">
  <div class="locator" bind:this={container} data-testid="locator-map" aria-label="Location of {title}"></div>
  <!-- The coordinates stay visible, not merely an aria-label. A map conveys
       position only to people who can see it and only where WebGL renders, so
       the text carries the same information for screen-reader users, for devices
       without WebGL, and for anyone wanting to copy the position elsewhere.

       The number of decimals is part of the claim: 4 places is ~11 m, which for
       an area centroid good to kilometres is the most precise-looking thing on
       the page. An approximate position gets 2 places (~1 km) and its radius
       stated outright. -->
  <!-- And something to do with them: open the spot in the phone's maps app, or copy it. -->
  {#if !lines}
  <figcaption>
    <span class="pos">{positionText}</span>{#if accuracyM}<span>{' '}· ±{(accuracyM / 1000).toFixed(1)} km</span>{/if}
    <span class="pos-acts">
      <!-- Not for an area centroid: it is good to kilometres, and a maps app would navigate to it. -->
      {#if !accuracyM}<a class="ks-btn ks-btn-small" href={mapsHref} target="_blank" rel="noopener noreferrer">Open in Maps</a>{/if}
      <button type="button" class="ks-btn ks-btn-small" onclick={copyPosition}>{copied ? 'Copied' : 'Copy position'}</button>
    </span>
    <span class="vh" role="status">{copied ? 'Position copied' : ''}</span>
  </figcaption>
  {/if}
</figure>

<style>
  .locator-figure { margin: 1rem 0; }
  .locator:global(.picking) { cursor: crosshair; outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  .locator {
    /* The page may ask for a taller map where it has the room. */
    height: var(--ks-locator-height, 14rem);
    border-radius: 8px;
    overflow: hidden;
  }
  figcaption {
    display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem;
    padding-top: 0.5rem;
    font-size: var(--ks-text-sm);
    color: var(--ks-page-muted);
    font-variant-numeric: tabular-nums;
  }
  .pos-acts { display: flex; gap: 0.5rem; }
  .pos-acts .ks-btn { color: var(--ks-page-ink); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
