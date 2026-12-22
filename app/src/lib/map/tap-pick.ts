import { TAP_ORDER } from './area-layers';

/**
 * What one tap means, decided in one place: gather what is in reach, rank it, then open one thing,
 * offer a short list, or do nothing. Pure, so the map only gathers hits and acts on the answer.
 */

export type TapKind =
  | 'waypoint' | 'hike-mark' | 'explore-place' | 'landmark' | 'gate' | 'water' | 'trailhead'
  | 'route' | 'cluster' | 'hike-day' | 'hike-all' | 'trip-day' | 'track'
  | 'path' | 'waterway' | 'cliff' | 'place';

export interface TapHit {
  kind: TapKind;
  /** Identity for de-duplication: a route's pin and line share it ('route:<id>'), a place's label and outline share it. */
  key: string;
  name: string;
  /** The MapLibre layer that drew it (for the layer-scoped handlers). */
  layer: string;
  /** Drawn under the finger itself (each layer's own hit size), not only within the tap radius. */
  under: boolean;
  /** True for a place hit only through its fill (open ground inside it). */
  fillOnly?: boolean;
  /** One fact for the list row: '5.6 km, +700 m', 'Paid entry, gates 08:00–19:00'. */
  fact?: string;
  /** Whatever the opener needs (feature properties, ids, lngLat). */
  data: unknown;
}

/** Out below zoom 11, mid from 11 to below 14, close from 14. */
export type ZoomBand = 'out' | 'mid' | 'close';

export function zoomBand(z: number): ZoomBand {
  if (z < 11) return 'out';
  return z < 14 ? 'mid' : 'close';
}

/** The kinds each band emphasises, which rank ahead of the rest. */
export const BAND_KINDS: Record<ZoomBand, TapKind[]> = {
  out: ['place'],
  mid: ['route', 'cluster', 'hike-all', 'hike-day', 'trip-day'],
  close: ['path', 'landmark', 'explore-place', 'gate', 'water', 'waterway', 'trailhead']
};

/** The kinds each TAP_ORDER entry stands for. Gates, water and trailheads are landmarks to it. */
const ORDER_KINDS: Record<string, TapKind[]> = {
  'trip-waypoint': ['waypoint'],
  'hike-night': ['hike-mark'],
  'hike-warning': ['hike-mark'],
  'hike-waypoint': ['hike-mark'],
  'explore-place': ['explore-place'],
  'hike-day-line': ['hike-day'],
  pins: ['route'],
  'pins-cluster': ['cluster'],
  landmark: ['landmark', 'gate', 'water', 'trailhead'],
  'hike-all-line': ['hike-all']
};

/** Kinds top first: TAP_ORDER's, then the plain features it does not list, then places. */
const KIND_ORDER: TapKind[][] = [
  ...TAP_ORDER.map((id) => ORDER_KINDS[id] ?? []),
  ['trip-day'], ['track'], ['path'], ['waterway'], ['cliff'], ['place']
];

const orderOf = (kind: TapKind): number => KIND_ORDER.findIndex((kinds) => kinds.includes(kind));

/** How good a hit is as the one that stands for its key: under before near, then not a fill. */
const standing = (hit: TapHit): number => (hit.under ? 2 : 0) + (hit.fillOnly ? 0 : 1);

/**
 * One hit for each key, in the order the keys first appear. It is fill-only only if all of them are,
 * and under the finger if any that is not a fill is (a place's fill does not make its near outline
 * solid under the finger). A best hit with no name takes another's.
 */
export function dedupe(hits: TapHit[]): TapHit[] {
  const groups = new Map<string, TapHit[]>();
  for (const hit of hits) {
    const group = groups.get(hit.key);
    if (group) group.push(hit);
    else groups.set(hit.key, [hit]);
  }
  return [...groups.values()].map((group) => {
    const best = group.reduce((a, b) => (standing(b) > standing(a) ? b : a));
    const solid = group.filter((x) => !x.fillOnly);
    return {
      ...best,
      name: best.name || (group.find((x) => x.name)?.name ?? ''),
      under: (solid.length ? solid : group).some((x) => x.under),
      fillOnly: solid.length === 0
    };
  });
}

/** Under the finger first, then the band's kinds, then the tap order, then as gathered. */
export function rankHits(hits: TapHit[], band: ZoomBand): TapHit[] {
  const emphasised = BAND_KINDS[band];
  return [...hits].sort(
    (a, b) =>
      Number(b.under) - Number(a.under) ||
      Number(emphasised.includes(b.kind)) - Number(emphasised.includes(a.kind)) ||
      orderOf(a.kind) - orderOf(b.kind)
  );
}

export type TapDecision = { kind: 'open'; hit: TapHit } | { kind: 'choose'; hits: TapHit[] } | { kind: 'none' };

/** The most rows the list offers. */
const LIST_MAX = 5;

/**
 * Opens the only thing in reach, or the only thing under the finger; otherwise offers a list. A
 * place's fill counts only in the out band. It never blocks another hit from opening, but in the out
 * band, where places rank first, it can lead a list.
 */
export function decideTap(hits: TapHit[], band: ZoomBand): TapDecision {
  const inReach = dedupe(hits).filter((x) => band === 'out' || !x.fillOnly);
  const ranked = rankHits(inReach, band);
  if (!ranked.length) return { kind: 'none' };
  const [top, ...rest] = ranked;
  const clear = rest.length === 0 || (top.under && !rest.some((x) => x.under && !x.fillOnly));
  return clear ? { kind: 'open', hit: top } : { kind: 'choose', hits: ranked.slice(0, LIST_MAX) };
}

/** The word a list row shows for each kind. */
export const KIND_LABEL: Record<TapKind, string> = {
  waypoint: 'Marked spot',
  'hike-mark': 'Waypoint',
  'explore-place': 'Place',
  landmark: 'Landmark',
  gate: 'Gate',
  water: 'Water',
  trailhead: 'Trailhead',
  route: 'Route',
  cluster: 'Routes',
  'hike-day': 'Day',
  'hike-all': 'Hike',
  'trip-day': 'Day',
  track: 'Track',
  path: 'Path',
  waterway: 'Stream',
  cliff: 'Cliff',
  place: 'Place'
};
