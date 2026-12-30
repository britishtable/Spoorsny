import { TAP_ORDER } from './area-layers';
import { TRAIL_LAYERS } from './area-style';

/**
 * What one tap means, decided in one place: gather what is in reach, rank it, then open one thing,
 * offer a short list, or do nothing. Pure, so the map only gathers hits and acts on the answer.
 */

export type TapKind =
  | 'waypoint' | 'hike-mark' | 'explore-place' | 'landmark' | 'gate' | 'water' | 'trailhead'
  | 'route' | 'cluster' | 'hike-day' | 'hike-all' | 'trip-day' | 'photo' | 'own-hike' | 'own-route'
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
  ['trip-day'], ['photo'], ['own-hike', 'own-route'], ['path'], ['waterway'], ['cliff'], ['place']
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
  const inReach = besideRouteLine(dedupe(hits), band).filter((x) => band === 'out' || !x.fillOnly);
  const ranked = rankHits(inReach, band);
  if (!ranked.length) return { kind: 'none' };
  const [top, ...rest] = ranked;
  const lead = strongestUnder(ranked);
  if (lead.length === 1) return { kind: 'open', hit: lead[0] };
  if (oneLeg(ranked)) return { kind: 'open', hit: legLine(ranked) };
  const clear = rest.length === 0 || (top.under && !rest.some((x) => x.under && !x.fillOnly));
  if (clear) return { kind: 'open', hit: top };
  // Point targets drawn over each other lead the list, as they are drawn (TAP_ORDER).
  const led = [...[...lead].sort((a, b) => orderOf(a.kind) - orderOf(b.kind)), ...ranked.filter((x) => !lead.includes(x))];
  return { kind: 'choose', hits: led.slice(0, LIST_MAX) };
}

/** Drawn at a point: a pin, cluster, marked spot, hike mark, landmark of any kind, or a photo's pin on its hike's line. */
const POINT_KINDS: TapKind[] = ['waypoint', 'hike-mark', 'explore-place', 'landmark', 'gate', 'water', 'trailhead', 'cluster', 'photo'];

/**
 * How strongly a hit under the finger holds it: 0 a point target (a route's hit stands for its pin
 * only when the pin is what drew it), 1 the open hike's day line, 2 anything else, 3 a line that is
 * under only through its 8 px reach (a path, stream or cliff) or a route's trail line.
 *
 * Broader than R16's letter on purpose: a lone point target (or, with none, the day line) beats every
 * tier-2 hit under the finger too (a trip line, a line of the hiker's own, a whole hike's line, a place's
 * name), as the old drawn-on-top order had it.
 */
function tier(hit: TapHit): number {
  if (POINT_KINDS.includes(hit.kind) || (hit.kind === 'route' && hit.layer === 'pins')) return 0;
  if (hit.kind === 'hike-day') return 1;
  return hit.kind === 'path' || hit.kind === 'waterway' || hit.kind === 'cliff' || onTrailLine(hit) ? 3 : 2;
}

/**
 * The point targets under the finger, or else the open hike's day lines: the strongest tier present
 * (R16). One alone opens over the lines beneath it: a pin on a path, a night mark where two days meet.
 * Several still make a list, which they lead. Empty when neither is under the finger.
 */
function strongestUnder(ranked: TapHit[]): TapHit[] {
  const under = ranked.filter((x) => x.under && !x.fillOnly);
  for (const t of [0, 1]) {
    const here = under.filter((x) => tier(x) === t);
    if (here.length) return here;
  }
  return [];
}

const onTrailLine = (hit: TapHit): boolean => hit.kind === 'route' && (TRAIL_LAYERS as readonly string[]).includes(hit.layer);

/** Plain lines: under the finger only through their 8 px reach. */
const BOX_LINES: TapKind[] = ['path', 'waterway', 'cliff'];

/**
 * Out and mid, where route lines are what the map shows (R20): a route's line under the finger is
 * what was aimed at, and the path, stream or cliff it is drawn on is only near. So a tap on a route
 * line over its own path opens the leg. Close in, where paths are emphasised, both stay under.
 */
function besideRouteLine(hits: TapHit[], band: ZoomBand): TapHit[] {
  if (band === 'close' || !hits.some((x) => x.under && onTrailLine(x))) return hits;
  return hits.map((x) => (BOX_LINES.includes(x.kind) ? { ...x, under: false } : x));
}

/** The trail layers a leg is opened on, the one drawn on top first. */
const LEG_LAYERS = ['area-trails', 'area-trails-approx', 'area-trails-faint', 'area-trails-faint-approx'];

/**
 * Several routes drawn on one shared path, and nothing else under the finger: that is one leg, not a
 * choice. One opens (legLine), and the trail line's own handler says which route the network names for
 * that ground and lists the others on its card (MapView's onTrailClick).
 */
function oneLeg(ranked: TapHit[]): boolean {
  const under = ranked.filter((x) => x.under && !x.fillOnly);
  return under.length > 1 && under.every(onTrailLine);
}

/**
 * Which of one leg's routes opens: the first on the strongest trail layer present, so a route on
 * 'area-trails' over one on 'area-trails-faint' opens on 'area-trails', the line drawn on top. That
 * layer's click handler then lists every route under the finger, on any trail layer (area-layers).
 */
function legLine(ranked: TapHit[]): TapHit {
  const under = ranked.filter((x) => x.under && !x.fillOnly);
  const rank = (x: TapHit) => LEG_LAYERS.indexOf(x.layer);
  return under.reduce((a, b) => (rank(b) < rank(a) ? b : a));
}

/**
 * The open multi-day hike's own route yields to its day lines and marks under the finger: they are
 * drawn over its pin and line, and say more. Only the hike's layers draw while it is open, so any day
 * line or mark is the open hike's.
 */
export function yieldToOpenHike(hits: TapHit[], openRouteId: string | null): TapHit[] {
  if (!openRouteId || !hits.some((x) => x.under && (x.kind === 'hike-day' || x.kind === 'hike-mark'))) return hits;
  return hits.filter((x) => x.key !== `route:${openRouteId}`);
}

/**
 * A route opened from under the finger on a trail line is answered by that line's own click handler
 * (its leg card), not by the map's: `layer` asks for one trail layer. A line only near the finger has
 * no click of its own, so the map's handler opens it.
 */
export function trailAnswers(d: TapDecision, layer?: string): boolean {
  return d.kind === 'open' && d.hit.under && onTrailLine(d.hit) && (layer === undefined || d.hit.layer === layer);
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
  photo: 'Photo',
  'own-hike': 'Hike',
  'own-route': 'Route to follow',
  path: 'Path',
  waterway: 'Stream',
  cliff: 'Cliff',
  place: 'Place'
};
