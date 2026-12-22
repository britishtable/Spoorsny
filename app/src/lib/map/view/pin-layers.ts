import type { Map as MapLibreMap } from 'maplibre-gl';
import { iconId } from '$lib/map/landmark-icons';
import { routesToGeoJSON } from '$lib/map/geojson';
import { clusterCountLayout, CLUSTER_RADIUS_PX, pinsPaint, uncertaintyPaint } from '$lib/map/pins';
import type { RouteIndexEntry } from '$lib/data/types';
import { BAND_FAINT, bandCurve } from '$lib/map/bands';
import type { CircleLayerSpecification, ExpressionSpecification } from 'maplibre-gl';

const ACTIVE: ExpressionSpecification = ['boolean', ['feature-state', 'active'], false];
const IS_APPROX: ExpressionSpecification = ['==', ['get', 'coordsSource'], 'area-approx'];

/** pinsPaint, strong in the mid band where routes lead. The pointed-at pin is always full. */
export function pinBandPaint(dotColor: string | null): NonNullable<CircleLayerSpecification['paint']> {
  const full = (rest: number): ExpressionSpecification => ['case', ACTIVE, 1, rest];
  // An approximate position stays hollow in every band (pins.ts).
  const fill = (rest: number): ExpressionSpecification => ['case', IS_APPROX, 0, ACTIVE, 1, rest];
  return {
    ...pinsPaint(dotColor),
    'circle-opacity': bandCurve(fill(BAND_FAINT), fill(1), fill(0.7)),
    'circle-stroke-opacity': bandCurve(full(BAND_FAINT), full(1), full(0.7))
  };
}

/** Where hikes start, under the route pins. Empty until the region's trailheads load (region-data). */
function addTrailheadLayer(map: MapLibreMap): void {
  map.addSource('trailheads', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'trailheads',
    type: 'symbol',
    source: 'trailheads',
    minzoom: 13,
    layout: { 'icon-image': iconId('trailhead'), 'icon-allow-overlap': true, 'icon-ignore-placement': true }
  });
}

/** The route pins, their clusters, and the selected route's uncertainty circle under them; and the trailheads. */
export function addPinLayers(map: MapLibreMap, entries: RouteIndexEntry[], dotColor: string | null): void {
  addTrailheadLayer(map);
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
      // Fainter outside the mid band, but less than the pins: the white count has to stay readable.
      'circle-opacity': bandCurve(0.5, 0.85, 0.6)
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
    paint: pinBandPaint(dotColor)
  });
}
