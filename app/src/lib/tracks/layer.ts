import type { LayerSpecification } from 'maplibre-gl';
import { regionContaining, type Region } from '$lib/map/region';
import { inBackdrop } from '$lib/map/backdrop';
import type { SavedTrack } from './store';

/**
 * Saved tracks as the map draws them. One colour for all of them, apart from the recording
 * (navy), the way still to go (terracotta) and the trip (orange).
 */
export const TRACK_COLOUR = '#7c3aed';
export const MY_TRACKS_SOURCE = 'my-tracks';
export const MY_TRACK_LAYERS = ['my-tracks-casing', 'my-tracks-line', 'my-tracks-marks', 'my-tracks-mark-label'] as const;

/** The most points of one segment that are drawn. The stored track keeps them all. */
const DRAWN_POINTS = 5000;

function thin(segment: SavedTrack['segments'][number]): [number, number][] {
  const step = Math.ceil(segment.length / DRAWN_POINTS);
  const out: [number, number][] = [];
  for (let i = 0; i < segment.length; i += step) out.push([segment[i][0], segment[i][1]]);
  const last = segment[segment.length - 1];
  if ((segment.length - 1) % step !== 0) out.push([last[0], last[1]]);
  return out;
}

export function tracksGeoJson(tracks: SavedTrack[]): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const t of tracks) {
    if (!t.visible) continue;
    features.push({
      type: 'Feature',
      properties: { id: t.id, name: t.name },
      // Segments stay apart: a gap in the track is not drawn as a line.
      geometry: { type: 'MultiLineString', coordinates: t.segments.map(thin) }
    });
    for (const m of t.marks) {
      features.push({ type: 'Feature', properties: { id: t.id, mark: m.name }, geometry: { type: 'Point', coordinates: [m.lon, m.lat] } });
    }
  }
  return { type: 'FeatureCollection', features };
}

/** The mapped region a track lies in, judged by the middle of its extent; null when in none. */
export function trackRegion(t: Pick<SavedTrack, 'bbox'>): Region | null {
  const [w, s, e, n] = t.bbox;
  return regionContaining((w + e) / 2, (s + n) / 2);
}

/**
 * Whether the map can show a track at all: its middle is on the country map. A track in no
 * region is drawn on the backdrop.
 */
export function trackOnMap(t: Pick<SavedTrack, 'bbox'>): boolean {
  const [w, s, e, n] = t.bbox;
  return inBackdrop((w + e) / 2, (s + n) / 2);
}

/**
 * What the map is to show for some tracks: the box round all of them that it can show, and the region to
 * have up for it, null when they are not all in one. Null when it can show none.
 */
export function framing(tracks: Pick<SavedTrack, 'bbox'>[]): { bbox: SavedTrack['bbox']; region: Region | null } | null {
  const shown = tracks.filter((t) => trackRegion(t) !== null || trackOnMap(t));
  if (shown.length === 0) return null;
  const [first, ...others] = shown.map(trackRegion);
  const [w, s, e, n] = [0, 1, 2, 3].map((i) => shown.map((t) => t.bbox[i]));
  const least = (of: number[]) => of.reduce((a, b) => Math.min(a, b));
  const most = (of: number[]) => of.reduce((a, b) => Math.max(a, b));
  return { bbox: [least(w), least(s), most(e), most(n)], region: others.every((r) => r?.id === first?.id) ? first : null };
}

export function myTrackLayers(): LayerSpecification[] {
  // Told apart by what they carry, not by geometry type: once tiled, a track of one segment
  // reports itself as a LineString and a filter on MultiLineString draws nothing (seen in the
  // browser test).
  const lines = ['has', 'name'] as never;
  const points = ['has', 'mark'] as never;
  return [
    {
      id: 'my-tracks-casing', type: 'line', source: MY_TRACKS_SOURCE, filter: lines,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 }
    },
    {
      id: 'my-tracks-line', type: 'line', source: MY_TRACKS_SOURCE, filter: lines,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': TRACK_COLOUR, 'line-width': 3.5 }
    },
    {
      id: 'my-tracks-marks', type: 'circle', source: MY_TRACKS_SOURCE, filter: points, minzoom: 10,
      paint: { 'circle-radius': 5, 'circle-color': TRACK_COLOUR, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }
    },
    {
      id: 'my-tracks-mark-label', type: 'symbol', source: MY_TRACKS_SOURCE, filter: points, minzoom: 12,
      layout: { 'text-field': ['get', 'mark'], 'text-font': ['Open Sans Regular'], 'text-size': 11, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-max-width': 10 },
      paint: { 'text-color': TRACK_COLOUR, 'text-halo-color': '#fff', 'text-halo-width': 1.4 }
    }
  ];
}
