import type { Map as MapLibreMap } from 'maplibre-gl';
import { routesToGeoJSON } from '$lib/map/geojson';
import { clusterCountLayout, CLUSTER_RADIUS_PX, pinsPaint, uncertaintyPaint } from '$lib/map/pins';
import type { RouteIndexEntry } from '$lib/data/types';

/** The route pins, their clusters, and the selected route's uncertainty circle under them. */
export function addPinLayers(map: MapLibreMap, entries: RouteIndexEntry[], dotColor: string | null): void {
  map.addSource('routes', {
    type: 'geojson',
    data: routesToGeoJSON(entries),
    // MapLibre parseInt()s string feature ids on GeoJSON sources, so our slug
    // ids become NaN and setFeatureState never matches. promoteId reads the id
    // from properties instead, which is what makes done/active styling work.
    promoteId: 'id',
    cluster: true,
    clusterRadius: 40,
    clusterMaxZoom: 13
  });

  // The circle gets its OWN source, deliberately not the clustered `routes`
  // one. Framing a selection on its uncertainty bounds lands the camera at
  // z11-12.2 (measured across viewports), below clusterMaxZoom 13, so the
  // selected point is inside a cluster and a filter against `routes` draws
  // nothing at all -- the feature the filter looks for does not exist at
  // that zoom. This was live and invisible until a browser check caught it.
  // An unclustered source of exactly one point cannot have that problem.
  map.addSource('selected-uncertainty', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] }
  });

  // Added first so it sits under every pin and cluster: a translucent disc
  // several kilometres across must never obscure the thing it describes.
  // It holds the SELECTED route alone (see the selection effect below),
  // because the 31 approximate routes share just 9 centroids and permanent
  // circles would be an overlapping soup. The reasoning is in pins.ts.
  map.addLayer({
    id: 'uncertainty',
    type: 'circle',
    source: 'selected-uncertainty',
    paint: uncertaintyPaint()
  });

  map.addLayer({
    id: 'pins-cluster',
    type: 'circle',
    source: 'routes',
    filter: ['has', 'point_count'],
    paint: {
      // Deliberately NOT the done-green (#4a6741, see the pins layer below):
      // a cluster says "several routes here", which is a different claim
      // from "you have done this one". Sharing a colour made green ambiguous.
      'circle-color': '#55606b',
      'circle-radius': CLUSTER_RADIUS_PX,
      'circle-opacity': 0.85
    }
  });
  map.addLayer({
    id: 'pins-cluster-count',
    type: 'symbol',
    source: 'routes',
    filter: ['has', 'point_count'],
    // Always drawn: in collision a count under an area name was dropped, leaving a blank
    // disc. It does take its place, padded out to the disc's size, so labels placed after
    // it (the area names, moved below it in area-layers) step beside the disc, not onto it.
    layout: clusterCountLayout(),
    paint: { 'text-color': '#fff' }
  });
  map.addLayer({
    id: 'pins',
    type: 'circle',
    source: 'routes',
    filter: ['!', ['has', 'point_count']],
    paint: pinsPaint(dotColor)
  });
}
