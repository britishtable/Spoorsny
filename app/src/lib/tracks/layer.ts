import type { LayerSpecification, LineLayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { regionContaining, type Region } from '$lib/map/region';
import { inBackdrop } from '$lib/map/backdrop';
import { ROUTE_LINE_SOURCE } from '$lib/map/route-lines';
import type { SavedTrack } from './store';

/**
 * The hiker's own lines as the map draws them: quiet, since many can be on at once. Hikes are thin and
 * green (--ks-accent-fill), routes to follow dotted and dark (--ks-ink), and the one chosen stands out.
 * Apart from the recording (navy), the way still to go (terracotta) and the trip (orange).
 */
export const HIKE_LINE_COLOUR = '#2f5d4e';
const ROUTE_LINE_COLOUR = '#1b2420';
const CHOSEN_WIDTH = 4.2;
export const MY_TRACKS_SOURCE = 'my-tracks';
export const OWN_LINE_LAYERS = ['own-hikes-line', 'own-chosen-casing', 'own-chosen-line', 'own-routes-line', 'my-tracks-marks', 'my-tracks-mark-label'] as const;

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

/** The lines switched on, each told what it is by `kind` (library/store's kindOfLine). One that is neither is not drawn. */
export function tracksGeoJson(
  tracks: SavedTrack[], kind: (id: string) => 'hike' | 'route' | null, chosen: string | null = null
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const t of tracks) {
    const is = t.visible ? kind(t.id) : null;
    if (!is) continue;
    features.push({
      type: 'Feature',
      properties: { id: t.id, name: t.name, kind: is, chosen: t.id === chosen },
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

type LinePaint = NonNullable<LineLayerSpecification['paint']>;

/** A hike's line where it is the one looked at: the one chosen, or the only one there (a hike's own small map, its picture). */
export function chosenLinePaint(): { casing: LinePaint; line: LinePaint } {
  return {
    casing: { 'line-color': '#fafaf7', 'line-width': 7, 'line-opacity': 0.9 },
    line: { 'line-color': HIKE_LINE_COLOUR, 'line-width': CHOSEN_WIDTH, 'line-opacity': 1 }
  };
}

export function myTrackLayers(): LayerSpecification[] {
  // Told apart by what they carry, not by geometry type: once tiled, a track of one segment
  // reports itself as a LineString and a filter on MultiLineString draws nothing (seen in the
  // browser test). Only a line has a kind, and only a spot on one has a mark.
  const is = (kind: string) => ['==', ['get', 'kind'], kind];
  const chosen = ['==', ['get', 'chosen'], true];
  const points = ['has', 'mark'] as never;
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
  const { casing, line } = chosenLinePaint();
  return [
    {
      id: 'own-hikes-line', type: 'line', source: MY_TRACKS_SOURCE, filter: is('hike') as never, layout: round,
      paint: { 'line-color': HIKE_LINE_COLOUR, 'line-width': 2.4, 'line-opacity': 0.7 }
    },
    { id: 'own-chosen-casing', type: 'line', source: MY_TRACKS_SOURCE, filter: chosen as never, layout: round, paint: casing },
    { id: 'own-chosen-line', type: 'line', source: MY_TRACKS_SOURCE, filter: ['all', is('hike'), chosen] as never, layout: round, paint: line },
    {
      // Over the casing: chosen, a route to follow is thicker and still dotted. Flat ends make each dash
      // a dot: round ones lengthen it, and it then reads as a footpath's dashes.
      id: 'own-routes-line', type: 'line', source: MY_TRACKS_SOURCE, filter: is('route') as never,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': ROUTE_LINE_COLOUR, 'line-width': ['case', ['get', 'chosen'], CHOSEN_WIDTH, 2.6], 'line-dasharray': [0.8, 2.4] }
    },
    {
      id: 'my-tracks-marks', type: 'circle', source: MY_TRACKS_SOURCE, filter: points, minzoom: 10,
      paint: { 'circle-radius': 5, 'circle-color': HIKE_LINE_COLOUR, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 }
    },
    {
      id: 'my-tracks-mark-label', type: 'symbol', source: MY_TRACKS_SOURCE, filter: points, minzoom: 12,
      layout: { 'text-field': ['get', 'mark'], 'text-font': ['Open Sans Regular'], 'text-size': 11, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-max-width': 10 },
      paint: { 'text-color': HIKE_LINE_COLOUR, 'text-halo-color': '#fff', 'text-halo-width': 1.4 }
    }
  ];
}

/**
 * Puts them on a map whose style is up: under its names, and over the written routes' lines, which are wider
 * and would hide a hike walked on one. (Icons on paths, and the routes' own names, are under those lines.)
 */
export function addOwnLines(map: Pick<MapLibreMap, 'addSource' | 'addLayer' | 'getStyle'>, data: GeoJSON.FeatureCollection): void {
  const names = map.getStyle().layers.find((l) =>
    l.type === 'symbol' && l.source !== ROUTE_LINE_SOURCE && l.layout?.['text-field'] !== undefined)?.id;
  map.addSource(MY_TRACKS_SOURCE, { type: 'geojson', data });
  for (const layer of myTrackLayers()) map.addLayer(layer, layer.type === 'line' ? names : undefined);
}
