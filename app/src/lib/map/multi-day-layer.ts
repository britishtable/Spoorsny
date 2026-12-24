/**
 * A multi-day hike on the map, while it is open: each day's line in its own colour, numbered at its
 * middle, a numbered mark where each night is spent, and the walker's waypoints, warnings marked as
 * warnings. A day drawn from a guess is dashed in its colour, as every approximate line is. Where a
 * day's line has a gap (a stretch nobody has mapped), nothing is drawn across it: the day is two lines.
 *
 * Colour is never the only cue (the numbers are), and every colour here is map paint, literal: it
 * draws over the light map in either page scheme. Each stands 3:1 against the map's paper and its
 * darkest landcover, and carries a white number at 4.5:1 (multi-day-layer.test.ts measures them).
 */
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { LayerSpecification, LineLayerSpecification } from 'maplibre-gl';
import { dayPieces, type DayCollection, type MultiDayHike } from '$lib/data/multi-day';

export const HIKE_LINE_SOURCE = 'hike-days';
export const HIKE_POINT_SOURCE = 'hike-points';
export const HIKE_LINE_LAYERS = ['hike-day-casing', 'hike-day-line'];

/** Blue, burnt orange, purple, teal, magenta: neighbouring days never share a hue family. */
export const DAY_COLOURS = ['#0b5394', '#9a3a00', '#6a2c91', '#00635a', '#9c1458'];
/** The night marks: the map's own ink. */
export const NIGHT_INK = '#22201c';
/** A waypoint the walker wrote as a warning. */
export const WARNING_COLOUR = '#b3261e';

export const dayColour = (day: number): string => DAY_COLOURS[(day - 1) % DAY_COLOURS.length];

export interface DayLineProps {
  day: number; label: string; colour: string; basis: 'mapped' | 'approximate';
  from: string; to: string; distanceM: number; ascentM: number; descentM: number;
  /** `chosen` when this is the day chosen, `other` when another is, `none` when no day is. */
  emphasis: 'chosen' | 'other' | 'none';
}

/** The open hike's days (matched on the route they belong to), with the chosen one brought forward. */
export function dayLineFeatures(all: DayCollection, routeId: string | null, chosen: number | null): FeatureCollection<LineString, DayLineProps> {
  return {
    type: 'FeatureCollection',
    features: all.features
      .filter((f) => routeId !== null && f.properties.routeId === routeId)
      .flatMap((f) => {
        const p = f.properties;
        const properties: DayLineProps = {
          day: p.day, label: String(p.day), colour: dayColour(p.day), basis: p.basis,
          from: p.from, to: p.to, distanceM: p.distanceM, ascentM: p.ascentM, descentM: p.descentM,
          emphasis: chosen === null ? 'none' : chosen === p.day ? 'chosen' : 'other'
        };
        return dayPieces(f.geometry.coordinates, p.gaps).map((coordinates) => ({
          type: 'Feature' as const, properties, geometry: { type: 'LineString' as const, coordinates }
        }));
      })
  };
}

export interface HikePointProps {
  kind: 'day' | 'night' | 'waypoint' | 'warning';
  label: string;
  /** What the mark is called on the map: a night's place, a waypoint's own words. */
  name: string;
  colour: string;
}

/** The point of a line nearest halfway along it. */
function middleOf(coords: number[][]): number[] {
  const steps = coords.map((c, i) => (i ? Math.hypot(c[0] - coords[i - 1][0], c[1] - coords[i - 1][1]) : 0));
  const half = steps.reduce((a, b) => a + b, 0) / 2;
  let walked = 0;
  let best = { i: 0, off: Infinity };
  for (let i = 0; i < coords.length; i++) {
    walked += steps[i];
    if (Math.abs(walked - half) < best.off) best = { i, off: Math.abs(walked - half) };
  }
  return coords[best.i];
}

/** The day numbers, the nights and the waypoints of the open hike. */
export function hikePointFeatures(all: DayCollection, routeId: string | null, hike: Pick<MultiDayHike, 'waypoints'> | null): FeatureCollection<Point, HikePointProps> {
  const mine = all.features.filter((f) => routeId !== null && f.properties.routeId === routeId);
  const point = (coords: number[], properties: HikePointProps) => ({ type: 'Feature' as const, properties, geometry: { type: 'Point' as const, coordinates: coords.slice(0, 2) } });
  return {
    type: 'FeatureCollection',
    features: [
      ...(hike?.waypoints ?? []).map((w) =>
        point([w.lon, w.lat], { kind: w.warning ? 'warning' : 'waypoint', label: w.warning ? '!' : '', name: w.name, colour: w.warning ? WARNING_COLOUR : NIGHT_INK })
      ),
      ...mine.flatMap((f) => {
        const p = f.properties;
        const c = f.geometry.coordinates;
        const at = p.sleep ? [p.sleep.lon, p.sleep.lat] : c[c.length - 1];
        return p.sleep ? [point(at, { kind: 'night', label: String(p.day), name: `Night ${p.day} · ${p.sleep.name}`, colour: NIGHT_INK })] : [];
      }),
      ...mine.map((f) => point(middleOf(f.geometry.coordinates), { kind: 'day', label: String(f.properties.day), name: '', colour: dayColour(f.properties.day) }))
    ]
  };
}

/** The box round a day's line, for the camera. */
export function dayBounds(coords: number[][]): [[number, number], [number, number]] {
  const xs = coords.map((c) => c[0]);
  const ys = coords.map((c) => c[1]);
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}

// ---- Every hike, under the purpose, none open -----------------------------------------------------

/** The source of every listed hike's whole line, drawn while the Multi-day hikes purpose is on. */
export const HIKE_ALL_SOURCE = 'hike-all';
/** One day colour for every hike: the name along the line, not the hue, tells them apart. */
export const OVERVIEW_COLOUR = DAY_COLOURS[0];

export interface HikeOverviewProps {
  routeId: string;
  name: string;
  basis: string;
}

/**
 * The days of each listed hike, but the one open (which draws day by day), as lines, and one point
 * per hike, nearest halfway along all its days, that carries its name: a long name will not fit
 * along a winding line.
 */
export function hikeOverviewFeatures(
  all: DayCollection, routeIds: string[], openId: string | null, names: Record<string, string>
): FeatureCollection<LineString | Point, HikeOverviewProps> {
  const listed = new Set(routeIds);
  const byHike = new Map<string, number[][][]>();
  const lines: Feature<LineString, HikeOverviewProps>[] = [];
  for (const f of all.features) {
    const id = f.properties.routeId;
    if (id === undefined || !listed.has(id) || id === openId) continue;
    for (const piece of dayPieces(f.geometry.coordinates, f.properties.gaps)) {
      const coordinates = piece.map((c) => [c[0], c[1]]);
      byHike.set(id, [...(byHike.get(id) ?? []), coordinates]);
      lines.push({ type: 'Feature', properties: { routeId: id, name: names[id] ?? '', basis: f.properties.basis }, geometry: { type: 'LineString', coordinates } });
    }
  }
  const labels: Feature<Point, HikeOverviewProps>[] = [...byHike].map(([id, parts]) => ({
    type: 'Feature', properties: { routeId: id, name: names[id] ?? '', basis: '' },
    geometry: { type: 'Point', coordinates: middleOf(parts.flat()) }
  }));
  return { type: 'FeatureCollection', features: [...lines, ...labels] };
}

/** Heavier than a trail from the opening zoom: a white casing, the line, and its hike's name. */
export function overviewLayers(): LayerSpecification[] {
  return [
    {
      id: 'hike-all-casing', type: 'line', source: HIKE_ALL_SOURCE, filter: ['==', ['geometry-type'], 'LineString'] as never,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 6, 15, 11] as never, 'line-opacity': 0.95 }
    },
    {
      id: 'hike-all-line', type: 'line', source: HIKE_ALL_SOURCE, filter: ['==', ['geometry-type'], 'LineString'] as never,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': OVERVIEW_COLOUR, 'line-dasharray': DASH,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 3.5, 15, 6.5] as never
      }
    },
    {
      id: 'hike-all-name', type: 'symbol', source: HIKE_ALL_SOURCE, filter: ['==', ['geometry-type'], 'Point'] as never,
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['Open Sans Regular'], 'text-size': 13,
        'text-anchor': 'top', 'text-offset': [0, 0.6], 'text-max-width': 12,
        // The hike's name is what tells the lines apart: it never gives way to a base-map label.
        'text-allow-overlap': true
      },
      paint: { 'text-color': OVERVIEW_COLOUR, 'text-halo-color': '#ffffff', 'text-halo-width': 2 }
    }
  ];
}

const kindIs = (...k: string[]) => ['match', ['get', 'kind'], k, true, false] as never;
const DASH = ['case', ['==', ['get', 'basis'], 'approximate'], ['literal', [2, 1.5]], ['literal', [1, 0]]] as unknown as NonNullable<LineLayerSpecification['paint']>['line-dasharray'];
const byEmphasis = (chosen: number, other: number, none: number) => ['match', ['get', 'emphasis'], 'chosen', chosen, 'other', other, none] as never;

/** The layers, bottom to top: casing, days, waypoints, nights, day numbers. */
export function dayLayers(): LayerSpecification[] {
  return [
    {
      id: 'hike-day-casing', type: 'line', source: HIKE_LINE_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': byEmphasis(2, 0, 1) },
      paint: {
        'line-color': '#ffffff',
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, byEmphasis(7, 5, 6), 15, byEmphasis(12, 8, 10)] as never,
        'line-opacity': byEmphasis(0.95, 0.6, 0.9)
      }
    },
    {
      id: 'hike-day-line', type: 'line', source: HIKE_LINE_SOURCE,
      layout: { 'line-join': 'round', 'line-sort-key': byEmphasis(2, 0, 1) },
      paint: {
        'line-color': ['get', 'colour'],
        'line-dasharray': DASH,
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, byEmphasis(4, 2.5, 3), 15, byEmphasis(7, 4, 5.5)] as never,
        'line-opacity': byEmphasis(1, 0.55, 1)
      }
    },
    {
      id: 'hike-waypoint', type: 'circle', source: HIKE_POINT_SOURCE, filter: kindIs('waypoint'), minzoom: 11,
      paint: { 'circle-radius': 4.5, 'circle-color': '#ffffff', 'circle-stroke-color': NIGHT_INK, 'circle-stroke-width': 2 }
    },
    {
      id: 'hike-waypoint-label', type: 'symbol', source: HIKE_POINT_SOURCE, filter: kindIs('waypoint'), minzoom: 13,
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['Open Sans Regular'], 'text-size': 11.5,
        'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-max-width': 10, 'text-optional': true
      },
      paint: { 'text-color': NIGHT_INK, 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 }
    },
    {
      id: 'hike-warning', type: 'circle', source: HIKE_POINT_SOURCE, filter: kindIs('warning'),
      paint: { 'circle-radius': 9, 'circle-color': WARNING_COLOUR, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }
    },
    {
      id: 'hike-warning-mark', type: 'symbol', source: HIKE_POINT_SOURCE, filter: kindIs('warning'),
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Open Sans Regular'], 'text-size': 13,
        'text-allow-overlap': true, 'text-ignore-placement': true
      },
      paint: { 'text-color': '#ffffff' }
    },
    {
      // A warning is named from further out than a waypoint: it is what the walker most wanted read.
      id: 'hike-warning-name', type: 'symbol', source: HIKE_POINT_SOURCE, filter: kindIs('warning'), minzoom: 12,
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['Open Sans Regular'], 'text-size': 12,
        'text-anchor': 'left', 'text-offset': [1.2, 0], 'text-max-width': 11,
        // A warning's words are never the label that gives way.
        'text-allow-overlap': true
      },
      paint: { 'text-color': WARNING_COLOUR, 'text-halo-color': '#ffffff', 'text-halo-width': 1.8 }
    },
    {
      id: 'hike-night', type: 'circle', source: HIKE_POINT_SOURCE, filter: kindIs('night'),
      paint: { 'circle-radius': 10, 'circle-color': NIGHT_INK, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }
    },
    {
      id: 'hike-night-label', type: 'symbol', source: HIKE_POINT_SOURCE, filter: kindIs('night'),
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Open Sans Regular'], 'text-size': 12.5,
        'text-allow-overlap': true, 'text-ignore-placement': true
      },
      paint: { 'text-color': '#ffffff' }
    },
    {
      id: 'hike-night-name', type: 'symbol', source: HIKE_POINT_SOURCE, filter: kindIs('night'), minzoom: 11,
      layout: {
        'text-field': ['get', 'name'], 'text-font': ['Open Sans Regular'], 'text-size': 12,
        'text-anchor': 'left', 'text-offset': [1.3, 0], 'text-optional': true, 'text-max-width': 12
      },
      paint: { 'text-color': NIGHT_INK, 'text-halo-color': '#ffffff', 'text-halo-width': 1.8 }
    },
    {
      id: 'hike-day-badge', type: 'circle', source: HIKE_POINT_SOURCE, filter: kindIs('day'),
      paint: { 'circle-radius': 10, 'circle-color': ['get', 'colour'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 }
    },
    {
      id: 'hike-day-number', type: 'symbol', source: HIKE_POINT_SOURCE, filter: kindIs('day'),
      layout: {
        'text-field': ['get', 'label'], 'text-font': ['Open Sans Regular'], 'text-size': 12.5,
        'text-allow-overlap': true, 'text-ignore-placement': true
      },
      paint: { 'text-color': '#ffffff' }
    }
  ] as LayerSpecification[];
}
