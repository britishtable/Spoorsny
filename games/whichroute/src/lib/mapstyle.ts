import type { StyleSpecification, LayerSpecification } from 'maplibre-gl';
import list from '../../../../app/src/lib/map/tile-regions.json';

/**
 * The published build reads the same map archives the app does, from tiles.spoorsny.app, by
 * the content-addressed names in the app's own list. Any other build reads app/static through
 * the dev server (vite.config.ts).
 */
const REMOTE = import.meta.env.VITE_REMOTE_TILES === '1';
const local = () => new URL('.', location.href).origin;
function archive(name: string, place: string): string {
  if (!REMOTE) return `pmtiles://${local()}/tiles/${name}-${place}.pmtiles`;
  const files = place === 'za'
    ? (list as { country: { name: string; sha256: string }[] }).country
    : (list as { regions: { id: string; files: { name: string; sha256: string }[] }[] }).regions.find((r) => r.id === place)?.files ?? [];
  const file = files.find((f) => f.name === name);
  if (!file) throw new Error(`No ${name} map is listed for ${place}`);
  return `pmtiles://https://tiles.spoorsny.app/${name}-${place}.${file.sha256.slice(0, 8)}.pmtiles`;
}
// Fonts come from the site the game is on: spoorsny.app/fonts when published, the dev server otherwise.
const glyphs = () => `${local()}/fonts/{fontstack}/{range}.pbf`;

export const ATTRIBUTION = '© OpenStreetMap contributors, elevation data from Copernicus DEM';
const FONT = ['Open Sans Regular'];
const CONTOUR = '#9b7650';

/**
 * The Spoorsny map, redrawn for reading slope: stronger contours with their heights written
 * on them and shading worked out from the heights. The same
 * map as Contour Golf's, but read from further out, so the heights are written from further out too
 * and the paths are quieter: the four lines are what is looked at.
 */
export function mapStyle(region: string): StyleSpecification {
  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': '#f3f2ec' } },
    { id: 'ocean', type: 'fill', source: 'backdrop', 'source-layer': 'ocean', paint: { 'fill-color': '#c9dde6' } },
    {
      id: 'landcover', type: 'fill', source: 'trails', 'source-layer': 'landcover',
      paint: {
        'fill-color': ['match', ['coalesce', ['get', 'natural'], ['get', 'landuse']],
          ['wood', 'forest'], '#a3bb8a', ['scrub', 'heath'], '#c6d3ab', ['vineyard', 'orchard'], '#e2d7ad',
          ['bare_rock'], '#d9d6d0', ['scree'], '#d0cec9', ['grassland'], '#dde5c2', ['beach', 'sand'], '#efe9cf', '#ecebe3'],
        'fill-opacity': 0.6
      }
    },
    { id: 'hillshade', type: 'hillshade', source: 'shade', paint: {
      'hillshade-exaggeration': 0.38, 'hillshade-shadow-color': '#3b4a44', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#55635c' } },
    { id: 'water', type: 'fill', source: 'trails', 'source-layer': 'water', paint: { 'fill-color': '#9cc3de' } },
    { id: 'waterways', type: 'line', source: 'trails', 'source-layer': 'waterways', minzoom: 10, layout: { 'line-cap': 'round' },
      paint: { 'line-color': '#3f8cc4', 'line-width': ['match', ['get', 'waterway'], 'river', 2.6, 1.1] } },
    { id: 'contours', type: 'line', source: 'contours', 'source-layer': 'contours', minzoom: 12.2,
      filter: ['!=', ['%', ['get', 'ele'], 100], 0],
      paint: { 'line-color': CONTOUR, 'line-width': 0.7, 'line-opacity': 0.6 } },
    { id: 'contours-index', type: 'line', source: 'contours', 'source-layer': 'contours', minzoom: 9,
      filter: ['==', ['%', ['get', 'ele'], 100], 0],
      paint: { 'line-color': CONTOUR, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 13, 1.4, 16, 2], 'line-opacity': 0.85 } },
    { id: 'roads', type: 'line', source: 'trails', 'source-layer': 'roads', minzoom: 10, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 5] } },
    { id: 'roads-edge', type: 'line', source: 'trails', 'source-layer': 'roads', minzoom: 10, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#b9b2a4', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 16, 1], 'line-gap-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 5] } },
    { id: 'paths', type: 'line', source: 'trails', 'source-layer': 'paths', minzoom: 11,
      paint: { 'line-color': '#6f4424', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 2], 'line-dasharray': [3, 1.6], 'line-opacity': 0.55 } },
    { id: 'contour-heights', type: 'symbol', source: 'contours', 'source-layer': 'contours', minzoom: 11,
      filter: ['==', ['%', ['get', 'ele'], 100], 0],
      layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'ele']], ' m'], 'text-font': FONT, 'text-size': 10.5, 'symbol-spacing': 220, 'text-max-angle': 30 },
      paint: { 'text-color': '#7a5a36', 'text-halo-color': '#f3f2ec', 'text-halo-width': 1.6 } },
    { id: 'peaks', type: 'symbol', source: 'trails', 'source-layer': 'peaks', minzoom: 11,
      layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11.5, 'text-offset': [0, 0.6], 'text-anchor': 'top',
        'symbol-sort-key': ['-', 0, ['to-number', ['get', 'ele'], 0]] },
      paint: { 'text-color': '#4c3a2c', 'text-halo-color': '#f3f2ec', 'text-halo-width': 1.4 } }
  ];
  return {
    version: 8,
    glyphs: glyphs(),
    sources: {
      trails: { type: 'vector', url: archive('trails', region), attribution: ATTRIBUTION },
      contours: { type: 'vector', url: archive('contours', region) },
      shade: { type: 'raster-dem', url: archive('terrain', region), encoding: 'mapbox', tileSize: 256, minzoom: 8, maxzoom: 12 },
      backdrop: { type: 'vector', url: archive('backdrop', 'za') }
    },
    layers
  };
}
