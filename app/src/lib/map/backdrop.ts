import type { GeoJSONSourceSpecification, LayerSpecification } from 'maplibre-gl';
import { REGIONS, regionContaining, type Region } from './region';

/**
 * The country backdrop: a sparse map of all South Africa, with Lesotho and Eswatini, that
 * sits behind every region's own map. Coast, borders, main roads, towns, large water,
 * reserves and a soft relief, and nothing a hiker would navigate by. Built by
 * tools/tiles/build-backdrop.sh; design in
 * docs/superpowers/specs/2026-12-17-country-backdrop-design.md.
 *
 * It is deliberately quieter than any region's map: it says where you are in the country
 * and where the regions lie, and must never pass for a hiking map.
 */

/** The box the archives are built for, and the box the camera is held to. Must equal build-backdrop.sh's. */
export const BACKDROP_BOUNDS = { west: 14, south: -37, east: 35.5, north: -20.5 };

/**
 * Where a region's own map begins. Below it only the backdrop draws; from it the region's
 * floor covers the backdrop inside the region's box and the region's layers draw on that.
 * 9 is where the backdrop's own detail ends and a region's relief begins.
 */
export const REGION_FROM_ZOOM = 9;

/**
 * How strongly a region's relief is drawn, as zoom and opacity pairs, from where a region
 * begins. Here because both reliefs must use it (see backdrop-relief): style.ts draws the
 * region's with it. Both ends were verified in a browser: a flat 0.25 made the overview a
 * dark mass, and holding 0.3 above zoom 13 smeared the close-in view.
 */
export const REGION_RELIEF_OPACITY = [9, 0.06, 11, 0.11, 13, 0.22, 14, 0.09, 15, 0.02];

const PAPER = '#f4f1ea';
const FONT = ['Open Sans Regular'];

/** A region's box as a closed ring, south-west first. */
const ring = (r: Region): [number, number][] => {
  const { west, south, east, north } = r.bbox;
  return [[west, south], [east, south], [east, north], [west, north], [west, south]];
};

/**
 * Everything of the backdrop but its names, bottom to top. The sea is last: borders run out
 * across territorial water, and the sea over them leaves only the part on land. The style
 * also lays the region's floor just under the sea (style.ts), so the sea is one sea inside
 * a region's box and outside it.
 */
export function backdropLayers(): LayerSpecification[] {
  return [
    {
      id: 'backdrop-parks',
      type: 'fill',
      source: 'backdrop',
      'source-layer': 'parks',
      paint: { 'fill-color': '#cfdcc0', 'fill-opacity': 0.5 }
    },
    {
      // Zoom-8 shading: a shape for the country below the regions. From zoom 9 it is held
      // to the region relief's own strength, because a relief raster is grey where the
      // ground is flat: its opacity is also how dark the paper is, and anything else draws
      // each region's box as a slab of a different tone. Blurred that far past its own
      // zoom it shows no hills, only that even tone, which is what is wanted.
      id: 'backdrop-relief',
      type: 'raster',
      source: 'backdrop-relief',
      paint: {
        'raster-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0.28, 7, 0.28, ...REGION_RELIEF_OPACITY],
        'raster-fade-duration': 0
      }
    },
    {
      id: 'backdrop-provinces',
      type: 'line',
      source: 'backdrop',
      'source-layer': 'provinces',
      minzoom: 4,
      paint: { 'line-color': '#9a8f80', 'line-width': 0.8, 'line-dasharray': [3, 2], 'line-opacity': 0.7 }
    },
    {
      // One step heavier than a province's and unbroken: where the country ends.
      id: 'backdrop-countries',
      type: 'line',
      source: 'backdrop',
      'source-layer': 'countries',
      paint: { 'line-color': '#8a8172', 'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1, 9, 1.6] }
    },
    {
      id: 'backdrop-water',
      type: 'fill',
      source: 'backdrop',
      'source-layer': 'water',
      paint: { 'fill-color': '#b5d0dd' }
    },
    {
      id: 'backdrop-rivers',
      type: 'line',
      source: 'backdrop',
      'source-layer': 'rivers',
      minzoom: 8,
      paint: { 'line-color': '#a9c8d8', 'line-width': 0.8 }
    },
    {
      id: 'backdrop-roads-primary',
      type: 'line',
      source: 'backdrop',
      'source-layer': 'roads',
      minzoom: 7,
      filter: ['match', ['get', 'highway'], ['primary', 'secondary'], true, false],
      paint: { 'line-color': '#cfc7bb', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.8, 12, 1.6] }
    },
    {
      id: 'backdrop-roads-trunk',
      type: 'line',
      source: 'backdrop',
      'source-layer': 'roads',
      minzoom: 4,
      filter: ['match', ['get', 'highway'], ['motorway', 'trunk'], true, false],
      paint: { 'line-color': '#b9ad9c', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.8, 9, 1.6, 12, 2.4] }
    },
    {
      id: 'backdrop-ocean',
      type: 'fill',
      source: 'backdrop',
      'source-layer': 'ocean',
      paint: { 'fill-color': '#c9dde6' }
    }
  ];
}

/**
 * The names of towns and cities across the country, drawn above everything. Inside the
 * region on screen they give way at the zoom the region's own names begin, or each town
 * would be named twice. With no region to give way to (null), they are named everywhere.
 */
export function backdropLabels(region: Region | null): LayerSpecification[] {
  const outsideOrZoomedOut = region
    ? ['any', ['<', ['zoom'], REGION_FROM_ZOOM], ['!', ['within', { type: 'Polygon', coordinates: [ring(region)] }]]]
    : true;
  // The most populous first: it wins a crowded spot.
  const biggestFirst = ['-', 0, ['to-number', ['get', 'population'], 0]];
  return [
    {
      id: 'backdrop-towns',
      type: 'symbol',
      source: 'backdrop',
      'source-layer': 'places',
      minzoom: 6.5,
      filter: ['all', ['match', ['get', 'place'], ['town', 'village'], true, false], outsideOrZoomedOut],
      layout: {
        'text-field': ['get', 'name'],
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 6.5, 10, 10, 12],
        'symbol-sort-key': biggestFirst,
        'text-padding': 6
      },
      paint: { 'text-color': '#5c564d', 'text-halo-color': PAPER, 'text-halo-width': 1.4 }
    },
    {
      id: 'backdrop-cities',
      type: 'symbol',
      source: 'backdrop',
      'source-layer': 'places',
      filter: ['all', ['==', ['get', 'place'], 'city'], outsideOrZoomedOut],
      layout: {
        'text-field': ['get', 'name'],
        'text-font': FONT,
        'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11, 9, 15],
        'symbol-sort-key': biggestFirst,
        'text-padding': 6
      },
      paint: { 'text-color': '#3a362f', 'text-halo-color': PAPER, 'text-halo-width': 1.6 }
    }
  ] as unknown as LayerSpecification[];
}

/**
 * Paper over the region's own box, between the backdrop and the region's layers: inside
 * the box, from the zoom the region begins, the map is the region's alone and nothing of
 * the backdrop's land shows through it. Clear below that, so the country reads as one map.
 */
export function regionFloor(region: Region): { source: GeoJSONSourceSpecification; layer: LayerSpecification } {
  return {
    source: {
      type: 'geojson',
      data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring(region)] } }
    },
    layer: {
      id: 'region-floor',
      type: 'fill',
      source: 'region-floor',
      paint: {
        'fill-color': PAPER,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], REGION_FROM_ZOOM - 0.5, 0, REGION_FROM_ZOOM, 1],
        'fill-antialias': false
      }
    }
  };
}

/**
 * Every region as a tinted box with its name, for the country view: where the detailed maps
 * are, each one something to tap (MapView frames it). They fade as a region's own map takes
 * over. The tint and outline go under the region's floor and the name above everything; the
 * style places them (style.ts).
 */
export function regionOutlines(): { source: GeoJSONSourceSpecification; layers: LayerSpecification[] } {
  return {
    source: {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: REGIONS.map((r) => ({
          type: 'Feature' as const,
          properties: { id: r.id, label: r.label },
          geometry: { type: 'Polygon' as const, coordinates: [ring(r)] }
        }))
      }
    },
    layers: [
      {
        id: 'region-outline-fill',
        type: 'fill',
        source: 'region-outlines',
        paint: {
          'fill-color': '#3f7a66',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], REGION_FROM_ZOOM, 0.12, 11, 0]
        }
      },
      {
        id: 'region-outline-line',
        type: 'line',
        source: 'region-outlines',
        paint: {
          'line-color': '#2f5d4e',
          'line-width': 1.2,
          'line-opacity': ['interpolate', ['linear'], ['zoom'], REGION_FROM_ZOOM, 0.9, 11, 0]
        }
      },
      {
        id: 'region-outline-name',
        type: 'symbol',
        source: 'region-outlines',
        // Below 5.5 the four boxes are a few pixels apart and their names a heap.
        minzoom: 5.5,
        maxzoom: 11,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 5.5, 10, 9, 13],
          'text-padding': 4
        },
        paint: {
          'text-color': '#7a3f24',
          'text-halo-color': '#fffdf9',
          'text-halo-width': 1.6,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 8.5, 1, 10, 0]
        }
      }
    ]
  };
}

/** Whether a point is on the country map at all. */
export function inBackdrop(lon: number, lat: number): boolean {
  const b = BACKDROP_BOUNDS;
  return lon >= b.west && lon <= b.east && lat >= b.south && lat <= b.north;
}

/** From this zoom the backdrop, built to zoom 9, has stopped reading as a map of the place. */
const BACKDROP_RUNS_OUT = 10.5;

/**
 * Whether the view is close in on a place no region covers: the backdrop has run out and
 * there is nothing finer to draw, so the map says so instead of looking broken.
 */
export function noDetailHere(centre: { lon: number; lat: number }, zoom: number): boolean {
  return zoom >= BACKDROP_RUNS_OUT && regionContaining(centre.lon, centre.lat) === null;
}

/** As much of a MapLibre map as showThroughRegion needs. */
interface StyledMap {
  getLayer(id: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
  setFilter(id: string, filter: never): unknown;
}

/**
 * For a region whose own map cannot be had (in the app, with no signal and no download):
 * its paper floor comes off and the backdrop names its towns, so the country map is the map
 * there too. Otherwise the hiker, who is most likely standing in that region, gets paper and
 * a coastline (seen on the emulator). `through` false puts both back.
 */
export function showThroughRegion(map: StyledMap, region: Region, through: boolean): void {
  if (map.getLayer('region-floor')) map.setLayoutProperty('region-floor', 'visibility', through ? 'none' : 'visible');
  for (const l of backdropLabels(through ? null : region)) {
    if (map.getLayer(l.id)) map.setFilter(l.id, (l as unknown as { filter: never }).filter);
  }
}
