import type { Map as MapLibreMap } from 'maplibre-gl';
import { placeLayers } from './style';

const OUTLINES = 'own-places';
const LABELS = 'own-places-labels';

/**
 * The places we drew ourselves, where OSM has no outline (data/places.geojson, built by
 * scripts/transform.ts). Each layer goes directly over its `parks-*` twin, so it sits in the stack
 * where that does and is looked at the same way. A basemap with no places gets none. Call on every
 * style load.
 */
export function addOwnPlaces(map: MapLibreMap, base: string): void {
  if (!map.getLayer('parks-label')) return;
  map.addSource(OUTLINES, { type: 'geojson', data: `${base}/data/places.geojson` });
  map.addSource(LABELS, { type: 'geojson', data: `${base}/data/places-labels.geojson` });
  const own = placeLayers('own-places', { source: OUTLINES }, { source: LABELS });
  // What lies over each twin in the style: the layer ours goes under.
  const above = { fill: 'parks-outline', outline: 'waterways', label: 'places-settlement' };
  for (const part of ['fill', 'outline', 'label'] as const) map.addLayer(own[part], above[part]);
}
