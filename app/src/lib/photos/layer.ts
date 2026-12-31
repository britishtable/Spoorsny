import type { LayerSpecification } from 'maplibre-gl';
import type { Hike } from '$lib/data/types';
import type { SavedTrack } from '$lib/tracks/store';
import { HIKE_LINE_COLOUR } from '$lib/tracks/layer';
import type { Photo } from './store';

/** The viewer's photos as pins on their hikes' lines: a white dot ringed in the lines' colour. */
export const PHOTO_PINS_SOURCE = 'photo-pins';
export const PHOTO_PIN_LAYERS = ['photo-pins-halo', 'photo-pins'] as const;

/** Pinned, live photos of the viewer whose hike's track is shown on the map. Properties: { id, trackId }. */
export function photoPinsGeoJson(photos: Photo[], hikes: Hike[], tracks: SavedTrack[]): GeoJSON.FeatureCollection {
  const shown = new Set(tracks.filter((t) => t.visible && !t.deleted).map((t) => t.id));
  const trackOf = new Map<string, string>();
  for (const h of hikes) if (!h.deleted && h.line && shown.has(h.line.fileId)) trackOf.set(h.id, h.line.fileId);
  const features: GeoJSON.Feature[] = [];
  for (const p of photos) {
    // A photo on a place ticked by hand is on no hike, so on no track.
    const trackId = p.hikeId ? trackOf.get(p.hikeId) : undefined;
    if (p.deleted || !p.pin || !trackId) continue;
    features.push({
      type: 'Feature',
      properties: { id: p.id, trackId },
      geometry: { type: 'Point', coordinates: [p.pin.lon, p.pin.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function photoPinLayers(): LayerSpecification[] {
  return [
    {
      id: 'photo-pins-halo', type: 'circle', source: PHOTO_PINS_SOURCE, minzoom: 11,
      paint: { 'circle-radius': 9, 'circle-color': '#ffffff', 'circle-opacity': 0.6, 'circle-blur': 0.4 },
    },
    {
      id: 'photo-pins', type: 'circle', source: PHOTO_PINS_SOURCE, minzoom: 11,
      paint: { 'circle-radius': 6, 'circle-color': '#ffffff', 'circle-stroke-color': HIKE_LINE_COLOUR, 'circle-stroke-width': 2.5 },
    },
  ];
}
