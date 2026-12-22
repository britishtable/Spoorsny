import { fromStore } from 'svelte/store';
import { base } from '$app/paths';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { FeatureCollection, LineString, MultiLineString } from 'geojson';
import type { RouteIndexEntry } from '$lib/data/types';
import { doneRouteIds } from '$lib/journal/store';
import { areaTrailLabelLayout, areaTrailPaint, trailFilter, trailLabelFilter, TRAIL_LAYERS } from '$lib/map/area-style';
import { routesToGeoJSON } from '$lib/map/geojson';
import { drawnByDay, hikeDays, openHike } from '$lib/map/multi-day-state';
import { uncertaintyBounds } from '$lib/map/pins';
import { pinBandPaint } from '$lib/map/view/pin-layers';
import { currentRegion } from '$lib/map/region';
import { activeSegmentFilter, ARROW_IMAGE, arrowImage, lineBounds, routeLineFilter, ROUTE_LINE_SOURCE } from '$lib/map/route-lines';
import { selection } from '$lib/map/selection';
import { ALL_NAMED_PATH_LAYER, NAMED_PATH_LAYER, otherPathNamesFilter, pathNameFilter } from '$lib/map/style';
import type { MapHost } from './host';

/** MapView's route props, read live: see MapView for what each one means. */
export interface RouteProps {
  readonly entries: RouteIndexEntry[];
  readonly openingEntries: RouteIndexEntry[] | undefined;
  readonly pathVocabulary: string[];
  readonly trailIds: string[];
  readonly faintIds: string[];
  readonly trailColors: Record<string, string>;
  readonly trailNames: Record<string, string>;
  readonly liftedId: string | null;
  readonly dotColor: string | null;
}

/** The routes: their pins and lines, the one selected, and an area's trails. Call while MapView is being set up. */
export function routesOn(host: MapHost, view: RouteProps) {
  const doneIds = fromStore(doneRouteIds);
  const picked = fromStore(selection);
  const hike = fromStore(openHike);
  const days = fromStore(hikeDays);
  const region = fromStore(currentRegion);

  // Bumped every time the pin source's data is replaced, so the feature-state
  // effects below can declare an explicit dependency on "the data currently in
  // the source" rather than relying on both effects happening to read `entries`
  // and hoping the scheduler runs them in source order.
  let dataVersion = $state(0);
  // Plain, non-reactive counter backing the bump above. `dataVersion++` would
  // read *and* write the reactive `dataVersion`, making the effect below
  // depend on the very state it writes — every write re-triggers the effect,
  // which writes again, forever (Svelte throws effect_update_depth_exceeded).
  // Deriving the new value from this untracked counter instead breaks that
  // self-dependency.
  let dataVersionCounter = 0;

  // Keep the pin source in step with the filtered entries. Without this,
  // MapView wrote the GeoJSON once inside map.on('load') and never again, so
  // narrowing the panel with search/filters left the map showing every pin.
  $effect(() => {
    const data = routesToGeoJSON(view.entries);
    if (!host.map || !host.loaded) return;
    (host.map.getSource('routes') as GeoJSONSource | undefined)?.setData(data);
    dataVersion = ++dataVersionCounter;
  });

  // The quiet label tier. Driven from the FULL in-region vocabulary the page
  // passes in, deliberately not from `entries` — `entries` is already narrowed
  // by the panel's search and filters, and narrowing the list must not
  // un-label the mountain underneath it.
  $effect(() => {
    const names = view.pathVocabulary;
    if (!host.map || !host.loaded) return;
    host.map.setFilter(NAMED_PATH_LAYER, pathNameFilter(names));
    // The tier under it names the rest, never the same line twice.
    host.map.setFilter(ALL_NAMED_PATH_LAYER, otherPathNamesFilter(names));
  });

  // Paint done state from the journal.
  $effect(() => {
    const done = doneIds.current;
    dataVersion; // re-run after the source data above is swapped
    if (!host.map || !host.loaded) return;
    // Every route the map can show, not only today's pins: inside an area the
    // lined routes are not pins, and a selected one's line must still read done.
    for (const e of view.openingEntries ?? view.entries) {
      if (!e.coords) continue;
      host.map.setFeatureState({ source: 'routes', id: e.id }, { done: done.has(e.id) });
      // The line reads done/to-do exactly as the pin does. promoteId on the
      // route-lines source (style.ts) is what makes a slug id match here.
      // Cleared as well as set, for the same reason the pin state is: a route
      // un-ticked in the journal must go back to to-do without a reload.
      if (e.hasLine) {
        host.map.setFeatureState({ source: ROUTE_LINE_SOURCE, id: e.id }, { done: done.has(e.id) });
      }
    }
  });

  // The selection the camera has already responded to.
  //
  // Plain and non-reactive on purpose: writing it must not re-trigger the effect
  // that reads it. The effect below has to re-run on every hover (it paints the
  // active pin), and the pins layer's own mouseenter/mouseleave fire constantly
  // as the pointer crosses pins -- which is exactly what panning does. Moving
  // the camera on every run therefore yanked the map back to the selected route
  // mid-pan, repeatedly. Measured: two flyTo calls from pointer movement alone,
  // returning the centre to the selection exactly. The camera belongs to the
  // user once it has arrived; it is the *change* of selection that owns it.
  let cameraFollowedId: string | null = null;

  // The lines for every route, fetched ONCE the first time a selection needs
  // them. Deliberately not part of routes-index.json: 184 entries would each
  // carry a few hundred coordinates for a shape only the selected route draws.
  let routeLines: FeatureCollection<LineString | MultiLineString, { routeId: string }> | null = null;
  // The one fetch, shared by every caller. A second call while the first is
  // in flight must wait for the SAME fetch, not resolve at once with
  // routeLines still null: a route picked from an area's list just after
  // entering it (whose trails had started the fetch) would otherwise fly to
  // its pin instead of framing its line.
  let routeLinesPromise: Promise<void> | null = null;

  function ensureRouteLines(): Promise<void> {
    return (routeLinesPromise ??= loadRouteLines());
  }

  async function loadRouteLines(): Promise<void> {
    try {
      const res = await fetch(`${base}/data/route-lines.geojson`);
      if (!res.ok) throw new Error(`HTTP ${res.status} for route lines`);
      routeLines = await res.json();
      const source = host.map?.getSource(ROUTE_LINE_SOURCE) as GeoJSONSource | undefined;
      if (source && routeLines) source.setData(routeLines);
      // The style names the image; the map has to be given it.
      if (host.map && !host.map.hasImage(ARROW_IMAGE)) host.map.addImage(ARROW_IMAGE, arrowImage());
    } catch (err) {
      // A failed fetch means no line draws, which is the same as a route that
      // has none — the map stays usable and the pin still carries the route.
      // Forget the failed fetch, so the next caller (another area, a route
      // chosen) tries again instead of sharing this failure for the session.
      routeLinesPromise = null;
      console.warn('MapView: could not load route lines', err);
    }
  }

  // Highlight and fly when the panel selects or hovers a route.
  $effect(() => {
    const { hoveredId, selectedId } = picked.current;
    // A multi-day hike open in the preview draws day by day (the hike layers): its single line steps
    // aside, but only once its day lines have landed, so a hike whose lines cannot be read keeps its own.
    const daysDrawn = drawnByDay(hike.current, selectedId, days.current, region.current.id) !== null;
    dataVersion; // re-run after the source data above is swapped
    if (!host.map || !host.loaded) return;
    const active = selectedId ?? hoveredId;
    for (const e of view.entries) {
      if (!e.coords) continue;
      host.map.setFeatureState({ source: 'routes', id: e.id }, { active: e.id === active });
    }
    const target = selectedId ? view.entries.find((e) => e.id === selectedId) : undefined;
    // The route's own line. Selection only — hovering fires constantly while
    // panning, and this both re-filters layers and moves the camera.
    // FILTER ONLY. This effect re-runs on every hover, and hover fires
    // constantly as the pointer crosses pins while panning — so anything that
    // moves the camera must live in the camera branch below, which runs once
    // per CHANGE of selection. Framing here yanked a panned view back on every
    // pointer sweep, the exact defect cameraFollowedId exists to prevent.
    if (target?.hasLine) {
      void ensureRouteLines().then(() => {
        // The selection may have moved on while the fetch was in flight; a
        // late arrival must not draw a route the user has left.
        if (!host.map || picked.current.selectedId !== selectedId) return;
        const lineId = daysDrawn ? null : selectedId;
        host.map.setFilter('route-line-casing', routeLineFilter(lineId));
        host.map.setFilter('route-line', routeLineFilter(lineId));
        host.map.setFilter('route-line-arrows', routeLineFilter(lineId));
        host.map.setFilter('route-line-active', activeSegmentFilter(picked.current.planSegmentIds));
      });
    } else {
      host.map.setFilter('route-line-casing', routeLineFilter(null));
      host.map.setFilter('route-line', routeLineFilter(null));
      host.map.setFilter('route-line-arrows', routeLineFilter(null));
      host.map.setFilter('route-line-active', activeSegmentFilter([]));
    }
    const approxRadius =
      target?.coordsSource === 'area-approx' && target.coordsAccuracyM
        ? target.coordsAccuracyM
        : null;

    // Show the uncertainty circle for the selected route and no other; an empty
    // collection is how it goes away again.
    (host.map.getSource('selected-uncertainty') as GeoJSONSource | undefined)?.setData(
      approxRadius && target?.coords
        ? {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [target.coords.lon, target.coords.lat] },
            properties: { coordsAccuracyM: approxRadius }
          }
        : { type: 'FeatureCollection', features: [] }
    );

    // Only a change of selection moves the camera. Recorded even when there is
    // nothing to fly to, so that selecting an unlocated route and then coming
    // back to a located one still counts as a change and still flies.
    if (selectedId !== cameraFollowedId) {
      cameraFollowedId = selectedId;
      if (target?.coords) {
        if (approxRadius) {
          // Do NOT fly to z14 here. That frames a ~1.5 km-wide view on a
          // position known to within kilometres, which asserts precisely the
          // precision this route does not have -- and it would push the circle
          // far outside the pane, leaving a full-screen tint with no visible
          // edge. Framing on the circle's own bounds instead makes the
          // uncertainty the subject: you see its whole extent, and the pin
          // sitting at the middle of it.
          host.map.fitBounds(uncertaintyBounds(target.coords.lon, target.coords.lat, approxRadius), {
            padding: 48,
            // A tight radius must not zoom in further than a surveyed route does.
            maxZoom: 14
          });
        } else if (target.hasLine) {
          // Framing the line rather than flying to the pin is the point of
          // having a line: you see the whole walk, not its trailhead.
          const coords = target.coords;
          const frame = () => {
            if (!host.map) return;
            const feature = routeLines?.features.find((f) => f.properties.routeId === target.id);
            const bounds = feature ? lineBounds(feature.geometry) : null;
            if (bounds) host.map.fitBounds(bounds, { padding: 64, maxZoom: 15 });
            else host.map.flyTo({ center: [coords.lon, coords.lat], zoom: 14, speed: 1.4 });
          };
          if (routeLines) frame();
          else {
            // First selection of the session: the file is still in flight, so
            // frame once it lands — and only if this selection is still the
            // one the camera is following, so a fast click-through does not
            // end on the wrong route's extent.
            void ensureRouteLines().then(() => {
              if (cameraFollowedId === selectedId && picked.current.selectedId === selectedId) frame();
            });
          }
        } else {
          host.map.flyTo({ center: [target.coords.lon, target.coords.lat], zoom: 14, speed: 1.4 });
        }
      }
    }
  });

  // Which trails draw. The lines are fetched the first time an area needs
  // them; the filter can be set before they land, and applies when they do.
  // The trails the lines were last asked for. trailIds is rebuilt as a new array whenever
  // the page re-derives it (the journal loading, for one), so the same trails must not
  // count as a new caller: after a failed fetch, only a real change or a chosen route
  // tries again.
  let trailsAskedFor = '';
  $effect(() => {
    const ids = view.trailIds;
    const faint = view.faintIds;
    if (!host.map || !host.loaded || !host.map.getLayer('area-trails')) return;
    const key = [...ids, '|', ...faint].join(',');
    if (ids.length + faint.length > 0 && key !== trailsAskedFor) void ensureRouteLines();
    trailsAskedFor = key;
    host.map.setFilter('area-trails', trailFilter(ids, 'mapped'));
    host.map.setFilter('area-trails-approx', trailFilter(ids, 'approximate'));
    host.map.setFilter('area-trails-faint', trailFilter(faint, 'mapped'));
    host.map.setFilter('area-trails-faint-approx', trailFilter(faint, 'approximate'));
  });

  // The area colours arrive with the page's areas.json, as the wash colours do.
  $effect(() => {
    const quiet = areaTrailPaint(view.trailColors, 'quiet')['line-color'];
    const faint = areaTrailPaint(view.trailColors, 'faint')['line-color'];
    const label = areaTrailLabelLayout(view.trailNames)['text-field'];
    if (!host.map || !host.loaded || !host.map.getLayer('area-trails')) return;
    for (const id of TRAIL_LAYERS) host.map.setPaintProperty(id, 'line-color', id.includes('-faint') ? faint : quiet);
    host.map.setLayoutProperty('area-trail-label', 'text-field', label);
  });

  // The route currently painted lifted. Plain, so writing it does not re-run
  // the effect that reads it; this effect is the one owner of `lifted`.
  let paintedLift: string | null = null;

  // One lifted trail at a time, and only one this area draws: a hovered pin
  // or a list row elsewhere must not lift a line that is not shown. Feature
  // state rather than a filter, because promoteId makes routeId the feature
  // id, so one state lifts every segment of the route together.
  $effect(() => {
    const id = view.liftedId && (view.trailIds.includes(view.liftedId) || view.faintIds.includes(view.liftedId)) ? view.liftedId : null;
    if (!host.map || !host.loaded || !host.map.getLayer('area-trails')) return;
    if (id === paintedLift) return;
    if (paintedLift) host.map.setFeatureState({ source: ROUTE_LINE_SOURCE, id: paintedLift }, { lifted: false });
    if (id) host.map.setFeatureState({ source: ROUTE_LINE_SOURCE, id }, { lifted: true });
    // Labels cannot read feature-state, so the name follows by filter.
    host.map.setFilter('area-trail-label', trailLabelFilter(id));
    paintedLift = id;
  });

  // Open dots inside an area, today's pins everywhere else.
  $effect(() => {
    const paint = pinBandPaint(view.dotColor);
    if (!host.map || !host.loaded) return;
    for (const [prop, value] of Object.entries(paint)) {
      host.map.setPaintProperty('pins', prop as Parameters<MapLibreMap['setPaintProperty']>[1], value);
    }
    // Inside an area every unlined route is its own small dot. Clustered, an
    // area fitted at z12-13 (below clusterMaxZoom) drew grey count badges in
    // place of most of its dots (measured: 3 clusters and 1 dot in Atlantic
    // (West)). Outside an area the clusters stay, as they were.
    void (host.map.getSource('routes') as GeoJSONSource | undefined)?.setClusterOptions({ cluster: view.dotColor === null });
  });

  return {
    /** A new style starts with an empty line source: what has been read goes back on it. */
    putLinesBack(): void {
      if (!host.map || !routeLines) return;
      (host.map.getSource(ROUTE_LINE_SOURCE) as GeoJSONSource | undefined)?.setData(routeLines);
      if (!host.map.hasImage(ARROW_IMAGE)) host.map.addImage(ARROW_IMAGE, arrowImage());
    },
    /** The pins were just added with fresh data: their done and selected states go on again. */
    pinsReplaced(): void { dataVersion = ++dataVersionCounter; }
  };
}
