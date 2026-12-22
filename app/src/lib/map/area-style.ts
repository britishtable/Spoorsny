import type {
  ExpressionSpecification,
  FillLayerSpecification,
  FilterSpecification,
  LineLayerSpecification,
  SymbolLayerSpecification
} from 'maplibre-gl';
import type { Polygon } from 'geojson';
import { PIN_COLOR_DONE } from './pins';
import { BAND_FAINT, bandCurve } from './style';
import type { AreaLevel } from '$lib/data/area-map';

/**
 * The Mountain Meanders areas, drawn as colour washes on the opening map.
 * See docs/superpowers/specs/2026-11-28-area-map-design.md.
 *
 * One source holds all eleven shapes; which of them draw is a filter, exactly
 * as the route lines do it, so the layers exist from load and only change what
 * they match.
 */
export const AREA_SOURCE = 'areas';

/**
 * Past this zoom the washes stop helping: the reader has zoomed in by hand and
 * wants the routes themselves. Everything area-drawn fades out over the half
 * level below it. This is the opening (top) level's threshold.
 */
export const AREA_WASH_MAX_ZOOM = 12;

/**
 * The sides level's threshold. Fitting Table Mountain lands past z12 on most
 * desktop screens (measured: z11.88 at 1280x720, z11.99 at 1366x768, z12.25
 * at 1440x900, z12.55 at 1920x1080), so with the top level's z12 its six sides
 * drew at a fraction of their strength, or not at all, and every pin showed.
 * 13.5 fades from 13, which clears the 1920x1080 fit; areaFitMaxZoom caps the
 * fit at 13 so a larger screen cannot pass it either.
 */
export const SIDES_WASH_MAX_ZOOM = 13.5;

/** How far below the threshold the fade begins. */
const FADE_BAND = 0.5;

/** The zoom past which this level's washes are gone, and pins show instead. */
export function washMaxZoom(level: AreaLevel): number {
  return level.kind === 'sides' ? SIDES_WASH_MAX_ZOOM : AREA_WASH_MAX_ZOOM;
}

/**
 * The highest zoom a fit to this level may choose, so the level's own washes
 * are at full strength when the camera arrives. Inside an area no wash draws,
 * and nothing caps the fit.
 */
export function areaFitMaxZoom(level: AreaLevel): number | undefined {
  return level.kind === 'inside' ? undefined : washMaxZoom(level) - FADE_BAND;
}

const HOVERED: ExpressionSpecification = ['boolean', ['feature-state', 'hovered'], false];

/** Fallback for an area whose colour is not known yet: a quiet neutral, never missing. */
const FALLBACK_COLOR = '#7a6e62';

function colorExpression(colors: Record<string, string>): ExpressionSpecification | string {
  const pairs = Object.entries(colors).flat();
  // ['match'] needs at least one label/output pair, so no colours means a constant.
  if (pairs.length === 0) return FALLBACK_COLOR;
  return ['match', ['get', 'areaId'], ...pairs, FALLBACK_COLOR] as unknown as ExpressionSpecification;
}

/**
 * Each area's name, by id, as colours are. Names come from the page as a prop,
 * not from the shapes: the geojson carries only ids. No names yet, or an id
 * with none, is an empty label, which draws nothing; never the raw id.
 */
function nameExpression(names: Record<string, string>): ExpressionSpecification | string {
  const pairs = Object.entries(names).flat();
  if (pairs.length === 0) return '';
  return ['match', ['get', 'areaId'], ...pairs, ''] as unknown as ExpressionSpecification;
}

/**
 * Fades `value` to 0 over the half level below `maxZoom`. ["zoom"] may only be
 * the input of a top-level interpolate, so the feature-state branch goes inside
 * the stop, not around it.
 */
function fadeOut(value: ExpressionSpecification | number, maxZoom: number): ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], maxZoom - FADE_BAND, value, maxZoom, 0];
}

const FILL_OPACITY: ExpressionSpecification = ['case', HOVERED, 0.45, 0.22];
const LINE_OPACITY = 0.9;
const LABEL_OPACITY = 1;

/**
 * The three zoom fades for one threshold: what MapView sets on the wash
 * layers when the level changes, alongside their zoom range.
 */
export function washFade(maxZoom: number): {
  'fill-opacity': ExpressionSpecification;
  'line-opacity': ExpressionSpecification;
  'text-opacity': ExpressionSpecification;
} {
  return {
    'fill-opacity': fadeOut(FILL_OPACITY, maxZoom),
    'line-opacity': fadeOut(LINE_OPACITY, maxZoom),
    'text-opacity': fadeOut(LABEL_OPACITY, maxZoom)
  };
}

/** Ids in the list draw; an empty list draws nothing. */
export function washFilter(ids: string[]): FilterSpecification {
  return ['in', ['get', 'areaId'], ['literal', ids]];
}

export function areaFillPaint(
  colors: Record<string, string>,
  maxZoom: number = AREA_WASH_MAX_ZOOM
): NonNullable<FillLayerSpecification['paint']> {
  return {
    'fill-color': colorExpression(colors),
    'fill-opacity': washFade(maxZoom)['fill-opacity'],
    // Antialiasing draws a hairline at the fill's own opacity along every edge,
    // which doubles up with area-line; the line is the edge.
    'fill-antialias': false
  };
}

/**
 * The area the reader has gone into: its wash fades to a faint tint with a
 * dashed outline (the spec's "Choosing an area"). Its own layers, apart from
 * the washes, so it is never hoverable or clickable and never reads as raised:
 * a wash is 0.22 at rest and 0.45 raised, this is 0.07. No fade with zoom, as
 * an area is often fitted past its level's wash threshold, where the washes are gone.
 */
export function enteredFilter(id: string | null): FilterSpecification {
  return washFilter(id ? [id] : []);
}

export function areaEnteredFillPaint(colors: Record<string, string>): NonNullable<FillLayerSpecification['paint']> {
  return {
    'fill-color': colorExpression(colors),
    'fill-opacity': 0.07,
    'fill-antialias': false
  };
}

export function areaEnteredLinePaint(colors: Record<string, string>): NonNullable<LineLayerSpecification['paint']> {
  return {
    'line-color': colorExpression(colors),
    'line-width': 1.6,
    'line-opacity': 0.85,
    'line-dasharray': [3, 2]
  };
}

export function areaLinePaint(
  colors: Record<string, string>,
  maxZoom: number = AREA_WASH_MAX_ZOOM
): NonNullable<LineLayerSpecification['paint']> {
  return {
    'line-color': colorExpression(colors),
    'line-width': ['case', HOVERED, 1.8, 0.8],
    'line-opacity': washFade(maxZoom)['line-opacity']
  };
}

/** Where an area's name may go, in the order tried: its middle, then a near ring, then a far one (ems). */
function anchorRing(r: number): (string | [number, number])[] {
  const d = Math.round(r * 0.7 * 10) / 10;
  return [
    'top', [0, r], 'bottom', [0, -r], 'left', [r, 0], 'right', [-r, 0],
    'top-left', [d, d], 'top-right', [-d, d], 'bottom-left', [d, -d], 'bottom-right', [-d, -d]
  ];
}
export const AREA_LABEL_ANCHORS = [
  'center', [0, 0], ...anchorRing(1.1), ...anchorRing(2.6), ...anchorRing(4)
] as unknown as ExpressionSpecification;

/**
 * The area's name, set in its middle.
 *
 * The design asks for a Georgia-like bold serif, but glyphs are self-hosted
 * (style.ts) and only Open Sans Regular ships in static/fonts. A stack that is
 * not there 404s and the layer draws nothing at all, so this uses the one font
 * there is until a serif's glyphs are added.
 */
export function areaLabelLayout(
  names: Record<string, string> = {}
): NonNullable<SymbolLayerSpecification['layout']> {
  return {
    'text-field': nameExpression(names),
    'text-font': ['Open Sans Regular'],
    'text-size': ['interpolate', ['linear'], ['zoom'], 9, 12, 12, 15],
    'text-max-width': 7,
    'text-letter-spacing': 0.02,
    // Always drawn. This layer sits below the route lines, so every symbol
    // layer above it (peak and place names, cluster counts) is placed first
    // and wins any collision; measured in the browser, that hid Table
    // Mountain's and Simon's Town's names behind peak and place labels at the
    // opening zoom. At the opening level the names ARE the map, so they draw
    // regardless, over the basemap's own labels if need be (the halo keeps
    // them legible).
    'text-allow-overlap': true,
    // Beside a cluster's disc, not on it. With variable anchors MapLibre first
    // tries every anchor without overlap, and only then falls back to the
    // first one with overlap (placement.ts): so a name still always draws,
    // but moves off a cluster count where there is room. The counts are
    // placed before the names for this (area-layers moves them above), with
    // a box padded out to the disc. Measured before this: at the opening
    // zoom of /?for=scrambles, Table Mountain, Chapman's Peak, Silvermine
    // and Simon's Town were each printed over a count, and neither read.
    // Two rings: just beside the disc first, then further out, which Table
    // Mountain needs at 1440 px wide, where five discs sit around its middle.
    'text-variable-anchor-offset': AREA_LABEL_ANCHORS,
    'text-justify': 'auto'
  };
}

export function areaLabelPaint(
  maxZoom: number = AREA_WASH_MAX_ZOOM
): NonNullable<SymbolLayerSpecification['paint']> {
  return {
    'text-color': '#2b241d',
    'text-halo-color': '#fffdf8',
    'text-halo-width': 2.6,
    'text-opacity': washFade(maxZoom)['text-opacity']
  };
}

/** The box around an area's outer ring, as fitBounds takes it; null for an empty shape. */
export function areaBounds(geometry: Polygon): [[number, number], [number, number]] | null {
  const ring = geometry.coordinates[0];
  if (!ring || ring.length === 0) return null;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const [lon, lat] of ring) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return [[west, south], [east, north]];
}

/**
 * Inside an area: every drawn route line, softly, in the area's colour. These
 * layers sit on the route-lines source (style.ts), whose promoteId is
 * `routeId`, so every segment of a route (approach, main, exit) shares one
 * feature id and one feature-state. Lifting a route therefore lifts all of its
 * segments at once, which is what the reader is pointing at.
 */
const LIFTED: ExpressionSpecification = ['boolean', ['feature-state', 'lifted'], false];
const DONE: ExpressionSpecification = ['boolean', ['feature-state', 'done'], false];

/** Full strength for the lifted route, `rest` for the others. */
const liftedOr = (rest: number): ExpressionSpecification => ['case', LIFTED, 1, rest];

/**
 * The route-line layers, in drawing order: the faint pair under the quiet pair,
 * so a route drawn at full strength sits over the faint ones around it. Each
 * pair is a solid layer and a dashed one, because a dash pattern cannot vary
 * by feature.
 */
export const TRAIL_LAYERS = ['area-trails-faint', 'area-trails-faint-approx', 'area-trails', 'area-trails-approx'] as const;

/** The dash of a line placed from descriptions and the terrain, not from a mapped path. */
export const APPROX_DASH = [2, 2];

/**
 * Route ids in the list draw, every segment of each; an empty list draws
 * nothing. With a basis, only that kind of line: `approximate` is a network
 * route with a guessed leg (scripts/trails.ts), and everything else, a
 * guide-drawn line with no basis included, is `mapped`.
 */
export function trailFilter(ids: string[], basis?: 'mapped' | 'approximate'): FilterSpecification {
  const listed: FilterSpecification = ['in', ['get', 'routeId'], ['literal', ids]];
  if (!basis) return listed;
  return ['all', listed, [basis === 'approximate' ? '==' : '!=', ['get', 'basis'], 'approximate']] as FilterSpecification;
}

/**
 * How a route line is painted: `quiet` where the zoom or an entered area asks
 * for it, `faint` for the rest under "All routes, faintly". Each route takes
 * its own area's colour (`colors`, by route id), so a view across two areas
 * reads as two areas; a route in no area takes the neutral fallback.
 */
export function areaTrailPaint(
  colors: Record<string, string>,
  strength: 'quiet' | 'faint'
): NonNullable<LineLayerSpecification['paint']> {
  const pairs = Object.entries(colors).flat();
  const own = (pairs.length === 0
    ? FALLBACK_COLOR
    : ['match', ['get', 'routeId'], ...pairs, FALLBACK_COLOR]) as ExpressionSpecification | string;
  return {
    // Written as a feature-state expression on purpose. Measured in Chromium
    // (Playwright, SwiftShader WebGL): a constant line-color beside
    // feature-state line-opacity and line-width drew the trails pale yellow
    // and the lifted one near-white instead of the area colour; with the
    // colour data-driven as well it draws true.
    // A done route keeps its done green, as its pin and its selected line do
    // (spec: done routes keep their done styling), faint or not. Lifting still
    // wins the strength below, so a lifted done trail is full and wide, and green.
    'line-color': ['case', DONE, PIN_COLOR_DONE, own] as ExpressionSpecification,
    // Routes lead in the mid band. The faint set is faint already and stays as it is.
    'line-opacity':
      strength === 'quiet'
        ? bandCurve(liftedOr(BAND_FAINT), liftedOr(1), liftedOr(0.7))
        : liftedOr(0.22),
    'line-width': ['case', LIFTED, 7, strength === 'quiet' ? 4 : 2.5]
  };
}

/**
 * The lifted route's label: its main segment only, so a route drawn as
 * approach, main and exit is named once. Labels cannot read feature-state, so
 * which route is labelled is this filter, not the `lifted` state; null labels
 * nothing.
 */
export function trailLabelFilter(id: string | null): FilterSpecification {
  return ['all', trailFilter(id ? [id] : []), ['==', ['get', 'role'], 'main']] as FilterSpecification;
}

/**
 * The lifted trail's name. The route-lines file carries ids only, so names
 * come in by route id as the area names do; an id with none draws nothing.
 *
 * A point label, set just above where the main segment starts, NOT along the
 * line. Measured in the browser: along-line placement drew 0 of Atlantic
 * (West)'s 20 names at the area's fit zoom (z12.8), because the hand-drawn
 * lines turn more than text-max-angle allows within a name's length; raising
 * the max angle far enough to place them bends the name round every wiggle.
 * The point form placed every name in view.
 */
export function areaTrailLabelLayout(
  names: Record<string, string> = {}
): NonNullable<SymbolLayerSpecification['layout']> {
  const pairs = Object.entries(names).flat();
  return {
    'text-field':
      pairs.length === 0
        ? ''
        : (['match', ['get', 'routeId'], ...pairs, ''] as unknown as ExpressionSpecification),
    'text-font': ['Open Sans Regular'],
    'symbol-placement': 'point',
    'text-size': 13,
    'text-anchor': 'bottom',
    'text-offset': [0, -0.6],
    'text-max-width': 12,
    // The one name the reader is pointing at: it draws even where a basemap
    // label or a dot would otherwise win the collision (the halo keeps it legible).
    'text-allow-overlap': true
  };
}

export function areaTrailLabelPaint(): NonNullable<SymbolLayerSpecification['paint']> {
  return {
    'text-color': '#2b241d',
    'text-halo-color': '#fffdf8',
    'text-halo-width': 2
  };
}
