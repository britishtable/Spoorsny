import type { GeoJSONSourceSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { GUIDE_COLOUR } from '$lib/map/guidance';
import type { Waypoint } from '$lib/track/recorder';
import { trackSegments } from '$lib/track/track';

type LinePoint = { lon: number; lat: number; resumed?: true };

/** A line for each stretch between pauses: none is drawn over ground that was not recorded. */
export function trackLine(points: LinePoint[]) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'MultiLineString' as const,
      coordinates: trackSegments(points).filter((s) => s.length > 1).map((s) => s.map((p) => [p.lon, p.lat]))
    }
  };
}

export function waypointFeatures(list: Waypoint[]) {
  return {
    type: 'FeatureCollection' as const,
    features: list.map((w) => ({
      type: 'Feature' as const, properties: { id: w.id, note: w.note },
      geometry: { type: 'Point' as const, coordinates: [w.lon, w.lat] }
    }))
  };
}

/** The track being recorded and the spots marked on it. */
export function addTrackLayers(map: MapLibreMap, points: LinePoint[], marks: Waypoint[]): void {
  // The breadcrumb track, under the hiker's dot: a white casing so it reads over any line.
  map.addSource('track', { type: 'geojson', data: trackLine(points) });
  map.addLayer({
    id: 'track-casing', type: 'line', source: 'track',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.9 }
  });
  map.addLayer({
    id: 'track-line', type: 'line', source: 'track',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#1b2a4a', 'line-width': 3 }
  });

  // Marked spots: small flags, above the lines and under the dot.
  map.addSource('waypoints', { type: 'geojson', data: waypointFeatures(marks) });
  map.addLayer({
    id: 'waypoints-dot', type: 'circle', source: 'waypoints',
    paint: { 'circle-radius': 7, 'circle-color': '#0f766e', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }
  });
  map.addLayer({
    id: 'waypoints-label', type: 'symbol', source: 'waypoints', minzoom: 12,
    layout: { 'text-field': ['get', 'note'], 'text-font': ['Open Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-max-width': 10 },
    paint: { 'text-color': '#0f766e', 'text-halo-color': '#fff', 'text-halo-width': 1.4 }
  });
}

/** The way still to go, under the hiker's dot. */
export function addGuideLayers(map: MapLibreMap, guide: GeoJSONSourceSpecification['data']): void {
  // The way still to go: the route's network pieces in the guide colour, solid or dashed as
  // the lines themselves are, and any straight piece dotted and named for what it is.
  map.addSource('guide', { type: 'geojson', data: guide });
  const isBasis = (...b: string[]) => ['match', ['get', 'basis'], b, true, false] as never;
  map.addLayer({
    id: 'guide-casing', type: 'line', source: 'guide', filter: isBasis('osm', 'track', 'approximate'),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 }
  });
  map.addLayer({
    id: 'guide-solid', type: 'line', source: 'guide', filter: isBasis('osm', 'track'),
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': GUIDE_COLOUR, 'line-width': 4 }
  });
  map.addLayer({
    id: 'guide-approx', type: 'line', source: 'guide', filter: isBasis('approximate'),
    layout: { 'line-join': 'round' },
    paint: { 'line-color': GUIDE_COLOUR, 'line-width': 4, 'line-dasharray': [2, 1.5] }
  });
  map.addLayer({
    id: 'guide-straight', type: 'line', source: 'guide', filter: isBasis('straight'),
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#22201c', 'line-width': 2, 'line-dasharray': [1, 2], 'line-opacity': 0.75 }
  });
  map.addLayer({
    id: 'guide-straight-label', type: 'symbol', source: 'guide', filter: isBasis('straight'),
    layout: {
      'symbol-placement': 'line', 'text-field': 'straight line', 'text-font': ['Open Sans Regular'],
      'text-size': 11, 'text-offset': [0, -0.8]
    },
    paint: { 'text-color': '#22201c', 'text-halo-color': '#fff', 'text-halo-width': 1.6 }
  });
}
