import { NATIVE } from '$lib/native/flag';
import { REMOTE_TILES } from './remote-tiles';
import { tileFileUrl } from './tile-manifest';
import type {
  ExpressionSpecification,
  FilterSpecification, LayerSpecification, RasterDEMSourceSpecification, StyleSpecification
} from 'maplibre-gl';
import { SHIPPED_REGION, REGIONS, type Region } from './region';
import { REGION_FROM_ZOOM, REGION_RELIEF_OPACITY, backdropLayers, backdropLabels, regionFloor, regionOutlines } from './backdrop';
import { backdropSources } from './backdrop-archives';
import { iconId } from './landmark-icons';
import {
  routeLineFilter, routeLinePaint, routeLineCasingPaint,
  activeSegmentFilter, routeLineActivePaint,
  routeArrowLayout, routeArrowPaint
} from './route-lines';
import type { ZoomBand } from './tap-pick';

/** The zooms where the mid and close bands begin (tap-pick's zoomBand). */
export const BAND_ZOOM = { mid: 11, close: 14 } as const;

/** How far below a boundary the ease into the next band starts, so a band is in full from its own first zoom. */
const BAND_EASE = 0.5;

/** A kind's opacity where its band does not emphasise it, as a share of its full strength. */
export const BAND_FAINT = 0.35;

/**
 * One opacity for each zoom band, eased over the half zoom below each boundary. The values may read
 * feature or feature-state: ['zoom'] may only be the input of a top-level interpolate, so they sit
 * in its stops.
 */
export function bandCurve(
  out: number | ExpressionSpecification,
  mid: number | ExpressionSpecification,
  close: number | ExpressionSpecification
): ExpressionSpecification {
  return [
    'interpolate', ['linear'], ['zoom'],
    BAND_ZOOM.mid - BAND_EASE, out,
    BAND_ZOOM.mid, mid,
    BAND_ZOOM.close - BAND_EASE, mid,
    BAND_ZOOM.close, close
  ];
}

/** `strong` in the named bands, `faint` in the others. */
export function bandOpacity(strong: number, faint: number, emphasisedIn: ZoomBand[]): ExpressionSpecification {
  const value = (band: ZoomBand) => (emphasisedIn.includes(band) ? strong : faint);
  return bandCurve(value('out'), value('mid'), value('close'));
}

export type Basemap = 'opentopo' | 'selfhosted';

// The basemap the app actually ships. OpenTopoMap was a staging basemap while the
// map UX was built; shipping it would reintroduce an external dependency.
export const SHIPPED_BASEMAP: Basemap = 'selfhosted';

/** The bundled PMTiles archives the self-hosted style reads, by name. */
export const TILE_ARCHIVES = ['trails', 'contours', 'hillshade', 'terrain'] as const;

/**
 * Where an archive lives: what the style's pmtiles:// URL names, and the key a downloaded copy
 * is registered under. On the published website and in the app it is the archive's public
 * address; in any other build, a path on the site. The app reads it by ranges until the region is
 * downloaded, then from the phone under the same key (see tiles.ts and region-packs.ts).
 */
export const tileArchiveUrl = (
  name: (typeof TILE_ARCHIVES)[number],
  base: string,
  region: Region = SHIPPED_REGION
) => (NATIVE || REMOTE_TILES ? tileFileUrl(name, region.id) : `${base}/tiles/${name}-${region.id}.pmtiles`);

export const ATTRIBUTION_OSM = '© OpenStreetMap contributors';
const ATTRIBUTION_OPENTOPO = `${ATTRIBUTION_OSM}, © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`;
const ATTRIBUTION_SELF = `${ATTRIBUTION_OSM}, elevation data from Copernicus DEM`;

// Self-hosted glyphs. MapLibre's demotiles font server is a demo service, not
// production infrastructure — depending on it would leave the app with an
// external, rate-limitable dependency for every label. The glyph PBFs are
// fetched into app/static/fonts/ by tools/tiles/fetch-fonts.sh.
// Both basemaps share this so switching cannot silently drop every label.
const glyphs = (base: string) => `${base}/fonts/{fontstack}/{range}.pbf`;

/** The quiet tier labelling every path the guides name anywhere. */
export const NAMED_PATH_LAYER = 'paths-named';

/**
 * Match paths by OSM name. An empty list matches nothing, which is how the
 * unselected state is expressed — the layers exist from style load and only
 * their filter changes, so nothing is added or removed at runtime.
 */
export function pathNameFilter(names: string[]): FilterSpecification {
  return ['in', ['get', 'name'], ['literal', names]];
}

const NO_PATHS = pathNameFilter([]);

/** The tier under it: every other named path, so a trail the guides never name is still named. */
export const ALL_NAMED_PATH_LAYER = 'paths-named-all';

/** Every named path the quiet tier does not already label: the two never name one line twice. */
export function otherPathNamesFilter(names: string[]): FilterSpecification {
  return ['all', ['has', 'name'], ['!', ['in', ['get', 'name'], ['literal', names]]]];
}

/** The layers a tap on a place answers to (plainTap, places.ts): its names and outlines, never its fill. The own-places ones are the app's own outlines. */
export const PLACE_LAYERS = ['parks-label', 'parks-outline', 'own-places-label', 'own-places-outline'];

/** Who a path is for, from its OSM tags: walkers only, walkers and bikes, or bikes only. */
export type BikeState = 'foot' | 'shared' | 'bike';

const FOOT_ALLOWED = ['yes', 'designated', 'permissive'];

/**
 * A path is the bikes' when walkers are told no, or it is a cycleway that does not say they are
 * welcome. It is shared only when it is a cycleway walkers may use, or carries an MTB grade. A bicycle
 * tag alone is not enough, yes or designated: mappers add them loosely (Kirstenbosch's footpaths carry
 * bicycle=yes, its Silvertree and Yellowwood tracks bicycle=designated, and the garden allows no
 * bikes). This is an app for walkers: everything else is a footpath, drawn as one. BIKE_STATE is the same rule for the
 * style; a test holds them together.
 */
export function bikeState(p: Record<string, unknown>): BikeState {
  const foot = String(p.foot ?? '');
  if (foot === 'no' || (p.highway === 'cycleway' && !FOOT_ALLOWED.includes(foot))) return 'bike';
  if (p.highway === 'cycleway' || p['mtb:scale'] !== undefined) return 'shared';
  return 'foot';
}

export const BIKE_STATE: ExpressionSpecification = [
  'case',
  [
    'any',
    ['==', ['get', 'foot'], 'no'],
    ['all', ['==', ['get', 'highway'], 'cycleway'], ['!', ['in', ['coalesce', ['get', 'foot'], ''], ['literal', FOOT_ALLOWED]]]]
  ],
  'bike',
  ['any', ['==', ['get', 'highway'], 'cycleway'], ['has', 'mtb:scale']],
  'shared',
  'foot'
];

const BIKE_COLOUR = '#6b4f8a';

/** A place's colour by its kind: the protected land darkest, a town park lightest. */
const PARK_COLOUR: ExpressionSpecification = [
  'match',
  ['get', 'kind'],
  ['national_park', 'reserve'], '#2f5d4e',
  'forest', '#3f6b3a',
  'garden', '#4f7d5a',
  '#6a7f5a'
];

/** Where a set of places is read from: a source, and its layer in it when the source is tiles. */
type PlaceSource = { source: string; 'source-layer'?: string };

/**
 * The three layers that draw places, from their outlines and their label points. The tiles' places
 * (`parks-*`) and the app's own outlines (`own-places-*`, own-places.ts) both come from here, so the
 * two cannot look different.
 */
export function placeLayers(prefix: 'parks' | 'own-places', outlines: PlaceSource, points: PlaceSource) {
  const fill: LayerSpecification = {
    // Parks, reserves, forests and gardens: barely a tint, so the landcover under them still
    // says what the ground is. The dashed edge is what shows where the place begins.
    id: `${prefix}-fill`,
    type: 'fill',
    ...outlines,
    minzoom: 9,
    // Places lead in the out band. Close in, the ground inside is what matters: the edge and
    // the name say where you are, and the tint goes.
    paint: { 'fill-color': PARK_COLOUR, 'fill-opacity': bandCurve(0.06, 0.06 * BAND_FAINT, 0) }
  };
  const outline: LayerSpecification = {
    id: `${prefix}-outline`,
    type: 'line',
    ...outlines,
    minzoom: 9,
    paint: { 'line-color': PARK_COLOUR, 'line-width': 1, 'line-dasharray': [4, 2], 'line-opacity': bandOpacity(0.6, 0.6 * BAND_FAINT, ['out', 'close']) }
  };
  const label: LayerSpecification = {
    // The names of parks, reserves, forests and gardens, each from the zoom its data gives it
    // (`lz`, larger places sooner), at a point inside the place. Above the landmark names in the
    // stack, so it is placed first: Kirstenbosch's point sits among its drinking fountains, and
    // under them it was never named. Across 108 views of the peninsula at z10-15, on a phone and a
    // desktop, this cost no peak its label (peaks sit apart from a place's middle) and named half
    // as many places again. The route pins, added above the style, still win. Larger places first.
    id: `${prefix}-label`,
    type: 'symbol',
    ...points,
    minzoom: 9,
    filter: ['>=', ['zoom'], ['get', 'lz']],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Open Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 15, 14],
      'text-letter-spacing': 0.05,
      'text-max-width': 8,
      'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'ha'], 0]]
    },
    paint: {
      'text-color': PARK_COLOUR,
      'text-halo-color': '#fff',
      'text-halo-width': 1.4,
      'text-opacity': bandOpacity(1, BAND_FAINT, ['out', 'close'])
    }
  };
  return { fill, outline, label };
}


const TRIP_COLOUR = '#f28c28';

/** Landmark icons: 60% at the zoom they appear, full size (24 px) by z15. */
function iconSize(minzoom: number): ExpressionSpecification {
  // Full size by z15, or a zoom later for a kind that only starts there (stops must climb).
  return ['interpolate', ['linear'], ['zoom'], minzoom, 0.6, Math.max(15, minzoom + 1), 1];
}

/** Landmarks from the trails archive's `pois` layer: kind, colour, first zoom. Huts first, so they win collisions. */
export const POI_KINDS: [string, string, number][] = [
  ['hut', '#b5442c', 10],
  ['water', '#1f78b4', 12],
  ['pass', '#7a5a42', 11],
  ['viewpoint', '#2a7f62', 12],
  ['cave', '#444444', 12],
  ['camp', '#8a6d00', 14],
  ['waterfall', '#1f78b4', 12],
  ['trailhead', '#3d5a80', 13],
  ['beacon', '#8d6e63', 13],
  ['toilets', '#5c677d', 14],
  ['history', '#7b2d26', 13],
  // Off by default in Layers (layer-groups.ts): the extras a hiker turns on.
  ['gate', '#6d6d6d', 14],
  ['picnic', '#4f772d', 14],
  ['food', '#b5651d', 14],
  ['shelter', '#9c6644', 14],
  ['info', '#2f6690', 15]
];

/**
 * The farm-gate layers' filter, leaving out the tiles' gates a park gate already draws (by their
 * OSM names: Kirstenbosch's "Gate 1"), so "Gates and stiles" switched on does not draw them twice.
 * Set by MapView once the region's landmarks are in.
 */
export function poiGateFilter(drawn: string[]): FilterSpecification {
  const gate: FilterSpecification = ['==', ['get', 'kind'], 'gate'];
  return drawn.length
    ? ['all', gate, ['!', ['in', ['coalesce', ['get', 'name'], ''], ['literal', drawn]]]] as FilterSpecification
    : gate;
}

function poiLayers(kind: string, colour: string, minzoom: number): LayerSpecification[] {
  const filter: FilterSpecification = ['==', ['get', 'kind'], kind];
  return [
    {
      // The kind's icon (landmark-icons.ts), supplied by the map's missing-image resolver.
      id: `pois-${kind}-dot`,
      type: 'symbol',
      source: 'trails',
      'source-layer': 'pois',
      minzoom,
      filter,
      // Out of label collision, as the circles were: an icon must not knock out a peak or route name.
      layout: { 'icon-image': iconId(kind), 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': iconSize(minzoom) }
    },
    {
      id: `pois-${kind}`,
      type: 'symbol',
      source: 'trails',
      'source-layer': 'pois',
      minzoom: Math.max(minzoom, 11),
      filter,
      layout: {
        // A trig beacon is named for the summit it sits on, whose peak label already says so:
        // two labels on one spot, and the beacon's would knock the peak's out. Its card has the name.
        'text-field': kind === 'beacon' ? '' : ['coalesce', ['get', 'name'], ''],
        'text-font': ['Open Sans Regular'],
        'text-size': kind === 'hut' ? 12 : 11,
        // Below the icon (12 px at z15), not on it; where another label is in the way, above it,
        // then to its right or left, before the name is dropped. A name with one place to go lost
        // out wherever two landmarks stood close, which read as "only some icons are named".
        'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
        'text-radial-offset': 1.1,
        // Placed first, so they win a crowded spot: huts, then history, then the rest.
        'symbol-sort-key': kind === 'hut' ? 0 : kind === 'history' ? 1 : 2
      },
      paint: { 'text-color': colour, 'text-halo-color': '#fff', 'text-halo-width': 1.4 }
    }
  ];
}

/**
 * Heights for the 3D view, Mapbox Terrain-RGB from tools/tiles/build-terrain.sh (z8-12).
 * Not part of the style: MapView adds it only while 3D is on, because a declared
 * source is read at once, and on the phone that means its whole archive in memory.
 */
export function terrainSource(base: string, region: Region = SHIPPED_REGION): RasterDEMSourceSpecification {
  return {
    type: 'raster-dem',
    url: `pmtiles://${tileArchiveUrl('terrain', base, region)}`,
    encoding: 'mapbox',
    tileSize: 256,
    minzoom: 8,
    maxzoom: 12,
    attribution: ATTRIBUTION_SELF
  };
}

function openTopo(base: string): StyleSpecification {
  return {
    version: 8,
    glyphs: glyphs(base),
    sources: {
      basemap: {
        type: 'raster',
        tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 17,
        attribution: ATTRIBUTION_OPENTOPO
      }
    },
    layers: [{ id: 'basemap', type: 'raster', source: 'basemap' }]
  };
}

/** The sources that are a region's own archives: their layers begin where the region does. */
const REGION_ARCHIVE_SOURCES = new Set(['trails', 'contours', 'hillshade']);

/**
 * Holds every layer of the region's own archives back to REGION_FROM_ZOOM. Below it the
 * country backdrop is the map, and the region's box has no floor to draw on: a region layer
 * showing there would sit on the backdrop's own roads and names.
 */
function fromWhereTheRegionBegins(layers: LayerSpecification[]): LayerSpecification[] {
  return layers.map((l) =>
    'source' in l && typeof l.source === 'string' && REGION_ARCHIVE_SOURCES.has(l.source)
      ? { ...l, minzoom: Math.max(l.minzoom ?? 0, REGION_FROM_ZOOM) }
      : l
  );
}

function selfHosted(base: string, region: Region): StyleSpecification {
  // Each region is drawn on the country backdrop (backdrop.ts). There is no mask over the
  // rest of the world and no edge line: the region's archives are cut at its box when they
  // are built (tools/tiles/clip-archive.sh), so nothing of it trails past the floor.
  const floor = regionFloor(region);
  const outlines = regionOutlines();
  const country = backdropLayers();
  const parks = placeLayers(
    'parks',
    { source: 'trails', 'source-layer': 'parks' },
    { source: 'trails', 'source-layer': 'parks_label' }
  );
  return {
    version: 8,
    glyphs: glyphs(base),
    sources: {
      trails: {
        type: 'vector',
        url: `pmtiles://${tileArchiveUrl('trails', base, region)}`,
        attribution: ATTRIBUTION_SELF
      },
      // Filled by MapView the first time a selection has a line: the file is
      // one static asset, fetched once, and until then this draws nothing.
      // promoteId lets feature-state carry the journal's done colour onto the
      // line, the same way it does for pins — MapLibre parseInt()s string
      // feature ids otherwise, so slug ids become NaN and nothing matches.
      'route-lines': {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'routeId'
      },
      // Described landmarks as points, filled by MapView from landmarks-<region>.json. Only
      // places with no map point of their own (Milner Vlakte) are drawn from it.
      landmarks: {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      },
      // The user's own trip, day by day, from static/data/trip-<region>.geojson.
      trip: {
        type: 'geojson',
        data: `${base}/data/trip-${region.id}.geojson`
      },
      contours: {
        type: 'vector',
        url: `pmtiles://${tileArchiveUrl('contours', base, region)}`,
        attribution: ATTRIBUTION_SELF
      },
      hillshade: {
        type: 'raster',
        url: `pmtiles://${tileArchiveUrl('hillshade', base, region)}`,
        tileSize: 256,
        // Built z9-13 by tools/tiles/build-hillshade.sh. Declaring the range
        // makes MapLibre overzoom past 13 instead of requesting absent tiles.
        minzoom: 9,
        maxzoom: 13,
        attribution: ATTRIBUTION_SELF
      },
      ...backdropSources(base),
      'region-floor': floor.source,
      'region-outlines': outlines.source
    },
    layers: fromWhereTheRegionBegins([
      { id: 'background', type: 'background', paint: { 'background-color': '#f4f1ea' } },
      // The country, then paper over this region's box. The sea follows the region's relief,
      // below: a region's archive carries no sea, so the backdrop's is the one sea inside
      // the box and outside.
      ...country.filter((l) => l.id !== 'backdrop-ocean'),
      // Where the regions are, on the country: the tint under the floor, so the region on
      // screen is not tinted by its own box.
      ...outlines.layers.filter((l) => l.type === 'fill'),
      floor.layer,
      {
        // A backdrop, not a feature layer: it gives the mountain its shape at a
        // glance while the 20 m contours stay the thing you actually read
        // elevation from. Kept low-opacity for that reason — at full strength it
        // muddies both the contours and the landcover fills above it.
        id: 'hillshade',
        type: 'raster',
        source: 'hillshade',
        paint: {
          // Relief compresses at overview zoom, where a flat 0.25 turned the
          // whole peninsula into a dark mass that buried the landcover and the
          // contours. Ramped: barely there when you are looking at the whole
          // map, full strength when you are close enough for shading to say
          // something about the ground. Verified in a browser at z10.3 and z12.5.
          //
          // Rises to full strength at z13, the top of what
          // tools/tiles/build-hillshade.sh actually builds, then decays: above
          // that MapLibre overzooms a pre-rendered raster, and the shading
          // turns to blur right where the contours and paths carry the detail.
          // Both ends verified in a browser — a flat 0.25 made the overview a
          // dark mass, and holding 0.3 above z13 smeared the close-in view.
          // The stops live in backdrop.ts: the country's relief must match them.
          'raster-opacity': ['interpolate', ['linear'], ['zoom'], ...REGION_RELIEF_OPACITY]
        }
      },
      // The sea, over the region's relief as well as its floor: the relief shades flat sea
      // grey, which drew the region's box on the water.
      ...country.filter((l) => l.id === 'backdrop-ocean'),
      // A region's box line, over the sea: Cape Town's box is mostly water.
      ...outlines.layers.filter((l) => l.type === 'line'),
      {
        // Grouped by what it is on the ground, not by which OSM tag was used:
        // scrub and heath are both fynbos here and must read as one cover type.
        // Vineyard is the single largest class in this region (296 polygons),
        // so it gets a colour of its own rather than being lumped with woodland.
        id: 'landcover',
        type: 'fill',
        source: 'trails',
        'source-layer': 'landcover',
        paint: {
          'fill-color': [
            'match',
            ['coalesce', ['get', 'natural'], ['get', 'landuse']],
            // Woodland is the darkest cover here, and the anchor the rest are
            // spaced against.
            ['wood', 'forest'], '#a9bd8c',
            // Fynbos — scrub and heath are the same vegetation on this
            // peninsula and must not read as two different covers.
            ['scrub', 'heath'], '#c3d0a6',
            // Vineyard and orchard get a warm ochre rather than a fourth green:
            // at 313 polygons combined they are the largest class, and there is
            // no lightness room left among the greens to separate them.
            ['vineyard', 'orchard'], '#e0cfa0',
            // Neutral and desaturated, so rock reads as rock beside the ochre
            // at a similar lightness.
            ['bare_rock'], '#d8d2ca',
            // Scree: a cooler grey than bare rock, so a loose slope reads apart from a slab.
            ['scree'], '#cfccc6',
            ['grassland'], '#dbe3bc',
            ['beach', 'sand'], '#efe4c6',
            '#ece7db'
          ],
          // Low enough that the hillshade beneath still shapes the terrain.
          'fill-opacity': 0.55
        }
      },
      {
        id: 'water',
        type: 'fill',
        source: 'trails',
        'source-layer': 'water',
        paint: { 'fill-color': '#a8c8e0' }
      },
      parks.fill,
      parks.outline,
      {
        // Rivers and streams: in kloofs they are both landmarks and water. A
        // seasonal one (intermittent=yes) is dashed, so dry is not a surprise.
        id: 'waterways',
        type: 'line',
        source: 'trails',
        'source-layer': 'waterways',
        minzoom: 10,
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': '#4a90c8',
          'line-width': [
            'interpolate', ['linear'], ['zoom'],
            10, ['match', ['get', 'waterway'], 'river', 1.2, 0.5],
            15, ['match', ['get', 'waterway'], 'river', 3, 1.4]
          ],
          'line-dasharray': ['case', ['==', ['get', 'intermittent'], 'yes'], ['literal', [3, 2]], ['literal', [1, 0]]]
        }
      },
      {
        // Cliffs: the line itself, then teeth on its right-hand side, which in OSM is the
        // downhill side, so the teeth point down the face.
        id: 'cliffs',
        type: 'line',
        source: 'trails',
        'source-layer': 'cliffs',
        minzoom: 12,
        paint: { 'line-color': '#5c4f42', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 16, 2] }
      },
      {
        id: 'cliffs-teeth',
        type: 'line',
        source: 'trails',
        'source-layer': 'cliffs',
        minzoom: 13,
        paint: {
          'line-color': '#5c4f42',
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3, 16, 5],
          'line-offset': 2,
          'line-dasharray': [0.25, 1.5]
        }
      },
      {
        // The 100 m index lines carry the mid zooms on their own. The archive
        // starts at z10, so that is the floor — below it there is nothing to draw.
        id: 'contours-index',
        type: 'line',
        source: 'contours',
        'source-layer': 'contours',
        minzoom: 10,
        filter: ['==', ['%', ['get', 'ele'], 100], 0],
        paint: {
          'line-color': '#c4a487',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 13, 1.1, 16, 1.8],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.45, 13, 0.7]
        }
      },
      {
        // 20 m intermediates are sub-pixel noise until you are close in, which
        // is the whole reason this is a separate layer rather than a width case.
        id: 'contours-intermediate',
        type: 'line',
        source: 'contours',
        'source-layer': 'contours',
        minzoom: 13,
        filter: ['!=', ['%', ['get', 'ele'], 100], 0],
        paint: {
          'line-color': '#c4a487',
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.8, 16, 0.8],
          'line-opacity': 0.55
        }
      },
      {
        // From where the region begins (fromWhereTheRegionBegins): below that the
        // country backdrop draws the national routes that orient you.
        // Only trunk and primary draw here — a few hundred features rather
        // than the 5,180 that made the overview unreadable.
        id: 'roads-major',
        type: 'line',
        source: 'trails',
        'source-layer': 'roads',
        filter: ['match', ['get', 'highway'], ['trunk', 'primary'], true, false],
        paint: {
          'line-color': '#cfc7bb',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 9, 1.2, 12, 2, 16, 3.5]
        }
      },
      {
        // Everything below primary. These are the streets you need once you are
        // looking for a trailhead, and noise before that.
        id: 'roads-minor',
        type: 'line',
        source: 'trails',
        'source-layer': 'roads',
        minzoom: 11,
        filter: ['!', ['match', ['get', 'highway'], ['trunk', 'primary'], true, false]],
        paint: {
          'line-color': '#cfc7bb',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 16, 2.5]
        }
      },
      {
        // Below z12 individual footpaths are indistinguishable from each other:
        // 10,555 of them rendered at the opening view as brown speckle that
        // buried the 13 route pins. They appear once they can be followed.
        id: 'paths',
        type: 'line',
        source: 'trails',
        'source-layer': 'paths',
        minzoom: 12,
        // A bike-only line is not a footpath: paths-bike-only draws it, in its own colour.
        filter: ['!=', BIKE_STATE, 'bike'],
        paint: {
          'line-color': '#8a5a3b',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 1.8],
          'line-dasharray': [3, 2],
          'line-opacity': bandOpacity(1, BAND_FAINT, ['close'])
        }
      },
      {
        // Cycleways and paths closed to walkers, solid, so a hiker sees at once which lines are
        // not theirs. An archive from before the bike tags has no cycleways; its foot=no paths still draw here.
        id: 'paths-bike-only',
        type: 'line',
        source: 'trails',
        'source-layer': 'paths',
        minzoom: 12,
        filter: ['==', BIKE_STATE, 'bike'],
        paint: {
          'line-color': BIKE_COLOUR,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 1.6],
          'line-opacity': bandOpacity(1, BAND_FAINT, ['close'])
        }
      },
      {
        // A path walkers share with bikes stays a footpath, with a small bike along it close in:
        // expect riders. Below the names, so a name wins the spot.
        id: 'paths-bike-shared',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'paths',
        minzoom: 14,
        filter: ['==', BIKE_STATE, 'shared'],
        layout: {
          'icon-image': iconId('bike'),
          // At 0.6 the glyph was a purple dot at z15; 0.75 reads as a bike.
          'icon-size': 0.75,
          'symbol-placement': 'line',
          'symbol-spacing': 300,
          'icon-rotation-alignment': 'viewport'
        }
      },
      {
        // The trip as a highlighter stroke under the route lines, so their solid or
        // dashed basis still reads on top of it.
        id: 'trip-line',
        type: 'line',
        source: 'trip',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': TRIP_COLOUR,
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 5, 14, 11],
          'line-opacity': 0.45
        }
      },
      {
        // A pale casing under the route line, for the same reason the 4e
        // highlight had one: a coloured line over brown contours reads as more
        // contour unless something separates it from them.
        id: 'route-line-casing',
        type: 'line',
        source: 'route-lines',
        filter: routeLineFilter(null),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: routeLineCasingPaint()
      },
      {
        // No minzoom. Unlike every path layer here, this comes from a GeoJSON
        // source rather than the tiles, so the archive's z11 floor does not
        // apply — the line draws the moment a route is selected, at any zoom,
        // including the opening view where 4e's highlight was invisible.
        id: 'route-line',
        type: 'line',
        source: 'route-lines',
        filter: routeLineFilter(null),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: routeLinePaint()
      },
      {
        // The plan the reader has chosen (hovering a route, or picking on the
        // route page). A separate layer
        // rather than a paint expression on `route-line`, because feature-state
        // already carries the journal's done colour and stacking a second
        // meaning onto it would make both harder to reason about.
        id: 'route-line-active',
        type: 'line',
        source: 'route-lines',
        filter: activeSegmentFilter([]),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: routeLineActivePaint()
      },
      {
        // Which way the route runs. Above the line so the chevrons sit on it,
        // and filtered with it so they appear and vanish together.
        //
        // On an out-and-back route the outbound and return arrows land on the
        // same ground pointing opposite ways and cancel out. That is a real
        // limit of drawing direction on geometry that doubles back — the
        // profile's marker is what carries direction there.
        id: 'route-line-arrows',
        type: 'symbol',
        source: 'route-lines',
        filter: routeLineFilter(null),
        layout: routeArrowLayout(),
        paint: routeArrowPaint()
      },
      {
        // Kloof, gorge, valley and ridge names: the ground's own names, in a quiet italic-ish
        // spaced brown so they never read as a path or a place.
        id: 'terrain-names',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'terrain_names',
        minzoom: 12,
        filter: ['all', ['has', 'name'], ['==', ['geometry-type'], 'LineString']],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'symbol-placement': 'line',
          'text-size': 11,
          'text-letter-spacing': 0.1,
          'text-max-angle': 50,
          'symbol-spacing': 500
        },
        paint: { 'text-color': '#8a6a4a', 'text-halo-color': '#f4f1ea', 'text-halo-width': 1.4 }
      },
      {
        // The same names mapped as points rather than along the kloof.
        id: 'terrain-names-point',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'terrain_names',
        minzoom: 12,
        filter: ['all', ['has', 'name'], ['==', ['geometry-type'], 'Point']],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': 11,
          'text-letter-spacing': 0.1
        },
        paint: { 'text-color': '#8a6a4a', 'text-halo-color': '#f4f1ea', 'text-halo-width': 1.4 }
      },
      {
        id: 'waterways-label',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'waterways',
        minzoom: 12,
        filter: ['has', 'name'],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'symbol-placement': 'line',
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 16, 12],
          'symbol-spacing': 400,
          'text-max-angle': 40
        },
        paint: { 'text-color': '#2f6f9f', 'text-halo-color': '#fff', 'text-halo-width': 1.3 }
      },
      {
        // Every other named path, a zoom after the quiet tier and in a lighter brown: the trails
        // no guide names are still named on the ground, so the map says so too. Below the quiet
        // tier in the stack, so a referenced name is placed first and wins a crowded line.
        // Its filter leaves out the quiet tier's names (otherPathNamesFilter), set at runtime with it.
        id: ALL_NAMED_PATH_LAYER,
        type: 'symbol',
        source: 'trails',
        'source-layer': 'paths',
        minzoom: 14,
        filter: otherPathNamesFilter([]),
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'symbol-placement': 'line',
          'text-size': ['interpolate', ['linear'], ['zoom'], 14, 10, 16, 11.5],
          'symbol-spacing': 400,
          'text-max-angle': 30,
          'symbol-sort-key': 2
        },
        paint: {
          'text-color': '#8f7a68',
          'text-halo-color': '#f4f1ea',
          'text-halo-width': 1.4
        }
      },
      {
        // The quiet tier: every path the guides name somewhere, labelled once
        // you are close enough to follow one. Held to z13 — a zoom later than
        // the paths themselves — because a label needs more room than a line.
        id: 'paths-named',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'paths',
        minzoom: 13,
        filter: NO_PATHS,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'symbol-placement': 'line',
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 16, 12],
          // A name repeats along its trail at this interval. Names here are
          // fragmented (Contour Path is 27 features), so each feature offers a
          // placement and collision thins them — which is ordinary topographic
          // cartography, and why text-allow-overlap must stay off.
          'symbol-spacing': 400,
          'text-max-angle': 30,
          // Lower wins a collision. The referenced tier scores 0.
          'symbol-sort-key': 1
        },
        paint: {
          'text-color': '#7a5a42',
          'text-halo-color': '#f4f1ea',
          'text-halo-width': 1.4
        }
      },
      {
        // Every peak marked, under its label: a peak whose label lost a collision still shows
        // where it is and can be tapped. A small dot far out, where icons would crowd the view.
        id: 'peaks-dot-small',
        type: 'circle',
        source: 'trails',
        'source-layer': 'peaks',
        minzoom: 11,
        maxzoom: 12,
        paint: {
          'circle-radius': 2,
          'circle-color': '#5b4636',
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 1
        }
      },
      {
        id: 'peaks-dot',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'peaks',
        minzoom: 12,
        layout: { 'icon-image': iconId('peak'), 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': iconSize(12) }
      },
      {
        // The four highest summits on the peninsula (Table Mountain 1086 m
        // down to Devil's Peak ~1000 m), anchoring the overview from the
        // opening view. The old >=1500 m threshold was set for the Cederberg,
        // whose summits exceed 2000 m; Table Mountain is only 1086 m, so
        // nothing here ever cleared it. minzoom 8 is deliberately below any
        // plausible opening zoom — fitBounds derives that zoom from the pane
        // size, so it varies with viewport (9.92 in the Playwright pane, ~10.3
        // in a desktop browser, lower on a phone); a minzoom inside that range
        // would leave some viewports with no peak label, reproducing the
        // defect this tier exists to fix. `ele` is the raw OSM tag, so it is a
        // string and may be unconvertible — to-number's second argument is
        // the fallback, and 0 sorts such peaks into the minor layer, never
        // here.
        id: 'peaks-headline',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'peaks',
        minzoom: 8,
        filter: ['>=', ['to-number', ['get', 'ele'], 0], 1000],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 7, 11, 10, 13],
          'text-offset': [0, 0.8],
          // Lower sort key wins a collision, so negate elevation: the highest
          // summit in a crowded cluster is the one that keeps its label.
          'symbol-sort-key': ['-', 0, ['to-number', ['get', 'ele'], 0]]
        },
        paint: { 'text-color': '#5b4636', 'text-halo-color': '#fff', 'text-halo-width': 1.2 }
      },
      {
        // The mid tier: ~18 summits between 600 m and 1000 m, including
        // Lion's Head (669 m). Drawn from z12, where you are looking at one
        // mountain rather than the whole peninsula. `ele` is the raw OSM tag,
        // so it is a string and may be unconvertible — to-number's second
        // argument is the fallback, and 0 sorts such peaks into the minor layer.
        id: 'peaks-major',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'peaks',
        minzoom: 12,
        filter: [
          'all',
          ['>=', ['to-number', ['get', 'ele'], 0], 600],
          ['<', ['to-number', ['get', 'ele'], 0], 1000]
        ],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 15, 13],
          'text-offset': [0, 0.8],
          // Lower sort key wins a collision, so negate elevation: the highest
          // summit in a crowded cluster is the one that keeps its label.
          'symbol-sort-key': ['-', 0, ['to-number', ['get', 'ele'], 0]]
        },
        paint: { 'text-color': '#5b4636', 'text-halo-color': '#fff', 'text-halo-width': 1.2 }
      },
      {
        // Everything under 600 m, plus peaks with no usable `ele` (which score
        // 0 via the to-number fallback). ~55 of these on the peninsula; they
        // belong at a zoom where you are looking at one mountain, not the
        // whole map.
        id: 'peaks-minor',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'peaks',
        minzoom: 14,
        filter: ['<', ['to-number', ['get', 'ele'], 0], 600],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 16, 12],
          'text-offset': [0, 0.8],
          'symbol-sort-key': ['-', 0, ['to-number', ['get', 'ele'], 0]]
        },
        paint: { 'text-color': '#5b4636', 'text-halo-color': '#fff', 'text-halo-width': 1.2 }
      },
      {
        id: 'landmark-places',
        type: 'symbol',
        source: 'landmarks',
        minzoom: 11,
        filter: ['==', ['get', 'kind'], 'place'],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 11, 15, 14],
          'text-letter-spacing': 0.08,
          'text-transform': 'uppercase',
          'text-max-width': 8
        },
        paint: { 'text-color': '#5a5040', 'text-halo-color': '#fff', 'text-halo-width': 1.6 }
      },
      {
        // The gates a place is entered by (Kirstenbosch's three, Silvermine's two), from the
        // place write-ups by way of landmarks-<region>.json: on by default, unlike the farm gates
        // of the tiles' pois layer, and named, so a walker can tell Gate 1 from Rycroft Gate.
        id: 'landmark-gates',
        type: 'symbol',
        source: 'landmarks',
        minzoom: 13,
        filter: ['==', ['get', 'kind'], 'park-gate'],
        layout: {
          'icon-image': iconId('gate'),
          'icon-size': iconSize(13),
          'icon-allow-overlap': true,
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': 11,
          'text-variable-anchor': ['top', 'bottom', 'right', 'left'],
          'text-radial-offset': 1.1,
          'text-max-width': 9,
          'symbol-sort-key': 1
        },
        paint: { 'text-color': '#4a4a4a', 'text-halo-color': '#fff', 'text-halo-width': 1.4 }
      },
      {
        // A day's badge: a disc in the trip colour, its letter or number on it. The stats
        // are in the card a tap opens, so the map carries one short mark per day.
        id: 'trip-badge',
        type: 'circle',
        source: 'trip',
        minzoom: 10,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': ['case', ['>', ['length', ['get', 'badge']], 2], 15, 11],
          'circle-color': TRIP_COLOUR,
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 2
        }
      },
      {
        id: 'trip-label',
        type: 'symbol',
        source: 'trip',
        minzoom: 10,
        filter: ['==', ['geometry-type'], 'Point'],
        layout: {
          'text-field': ['get', 'badge'],
          'text-font': ['Open Sans Regular'],
          'text-size': ['case', ['>', ['length', ['get', 'badge']], 2], 9, 13],
          'text-allow-overlap': true,
          'symbol-sort-key': -1
        },
        paint: { 'text-color': '#fff' }
      },
      ...POI_KINDS.flatMap(([kind, colour, minzoom]) => poiLayers(kind, colour, minzoom)),
      parks.label,
      {
        // 14 features in this region against suburb's 231 — the density that
        // makes an overview readable. This is what orients the map; peak labels
        // cannot, because route cluster badges outrank them in symbol collision.
        id: 'places-settlement',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'places',
        // Below 7, zoomed out past the region, its 14 labels stack into a few
        // pixels over empty background at the lowest text-size stop — the
        // mirror image of the reason peaks-headline is floored at 8. 7 sits
        // below every measured opening zoom (9.92 in the Playwright viewport,
        // 10.3 in a desktop browser, lower on a phone), so it still labels
        // the opening view on any device.
        minzoom: 7,
        filter: ['match', ['get', 'place'], ['city', 'town', 'village'], true, false],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': [
            'interpolate', ['linear'], ['zoom'],
            9, ['match', ['get', 'place'], 'city', 14, 'town', 11, 9],
            14, ['match', ['get', 'place'], 'city', 20, 'town', 16, 13]
          ],
          // Lower wins a collision, so rank city above town above village.
          'symbol-sort-key': ['match', ['get', 'place'], 'city', 0, 'town', 1, 2],
          'text-padding': 6
        },
        paint: {
          'text-color': '#4a4a4a',
          'text-halo-color': '#f4f1ea',
          'text-halo-width': 1.6
        }
      },
      {
        // 231 features. Useful once you are looking for a trailhead in a
        // particular suburb, overwhelming at any zoom before that.
        id: 'places-suburb',
        type: 'symbol',
        source: 'trails',
        'source-layer': 'places',
        minzoom: 13,
        filter: ['==', ['get', 'place'], 'suburb'],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 16, 12],
          'text-padding': 4
        },
        paint: {
          'text-color': '#6b6b6b',
          'text-halo-color': '#f4f1ea',
          'text-halo-width': 1.4
        }
      },
      // The country's towns and cities, above everything of the region.
      ...backdropLabels(region),
      ...outlines.layers.filter((l) => l.type === 'symbol')
    ])
  };
}

export function buildStyle(
  basemap: Basemap,
  base: string,
  region: Region = SHIPPED_REGION
): StyleSpecification {
  return basemap === 'opentopo' ? openTopo(base) : selfHosted(base, region);
}
