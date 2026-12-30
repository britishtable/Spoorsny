import type { Map as MapLibreMap, MapGeoJSONFeature } from 'maplibre-gl';
import { TRAIL_LAYERS } from '$lib/map/area-style';
import { REGION_FROM_ZOOM } from '$lib/map/backdrop';
import { EXPLORE_LAYER } from '$lib/map/explore-layer';
import { featureInfo } from '$lib/map/feature-info';
import { placeHit, placeKindLabel, type PlaceHit } from '$lib/map/places';
import { POI_KINDS } from '$lib/map/style';
import { decideTap, yieldToOpenHike, zoomBand, type TapDecision, type TapHit, type TapKind } from '$lib/map/tap-pick';

/**
 * Everything tappable within reach of a tap, read off the rendered map, for tap-pick's decideTap to
 * choose from. A hidden layer renders nothing, so it is never gathered.
 */

export interface TapSource {
  layers: readonly string[];
  /** Builds the hit from a rendered feature; null to skip it (a place with no name, an unknown kind). */
  hit(f: MapGeoJSONFeature): Omit<TapHit, 'under' | 'layer'> | null;
  /** Box half-size for "near" (default the tap radius); 0 = only under the finger. */
  nearPx?: number;
  /** Box half-size that still counts as under the finger (default 0: the tap point itself). */
  underPx?: number;
  /** Never under the finger: it yields to anything that is. */
  nearOnly?: boolean;
}

export const TAP_RADIUS_PX = 22;

/** The reach of a plain path, stream, cliff or place outline, and of a line of the hiker's own. */
const LINE_PX = 8;

/** The base map's landmarks: peaks, named places, park gates and every POI kind's icon and name. */
export const BASE_LANDMARK_LAYERS: readonly string[] = [
  'peaks-dot-small', 'peaks-dot', 'peaks-headline', 'peaks-major', 'peaks-minor', 'landmark-places', 'landmark-gates',
  ...POI_KINDS.flatMap(([k]) => [`pois-${k}`, `pois-${k}-dot`])
];

/** The open multi-day hike's marks: its warnings, nights and waypoints. */
export const HIKE_MARK_LAYERS = ['hike-warning', 'hike-night', 'hike-waypoint'];
const PLACE_LABEL_LAYERS = ['parks-label', 'own-places-label'];
/** What a place's name under the finger takes the tap from. */
const UNDER_A_NAME: TapKind[] = ['path', 'waterway', 'cliff'];

type Props = Record<string, unknown>;
const props = (f: MapGeoJSONFeature): Props => (f.properties ?? {}) as Props;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const lonLat = (f: MapGeoJSONFeature) => (f.geometry as GeoJSON.Point).coordinates as [number, number];
const spot = (f: MapGeoJSONFeature) => lonLat(f).map((n) => n.toFixed(5)).join(',');
const capitalised = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).replace(/-/g, ' ') : s);

/**
 * A named landmark is one thing however many layers draw it (its icon, its name, Explore's copy).
 * Other sources of landmarks (W5's trailheads) must key with this, so their hit merges with the base map's pois copy.
 */
export const landmarkKey = (f: MapGeoJSONFeature, kind: string): string => {
  const name = text(props(f).name);
  return name ? `lm:${name.toLowerCase()}` : `lm:${kind}@${spot(f)}`;
};

function landmarkKind(kind: string): TapKind {
  if (kind === 'park-gate' || kind === 'gate') return 'gate';
  return kind === 'water' || kind === 'waterfall' ? 'water' : 'landmark';
}

function route(f: MapGeoJSONFeature, id: unknown, kind: TapKind, name: unknown): Omit<TapHit, 'under' | 'layer'> | null {
  const routeId = text(id);
  return routeId ? { kind, key: `route:${routeId}`, name: text(name), data: { routeId } } : null;
}

/** A path, stream or cliff. The tiles cut one into many features, so it is told apart by what it says. */
const plain = (kind: TapKind) => (f: MapGeoJSONFeature): Omit<TapHit, 'under' | 'layer'> => {
  const info = featureInfo(f.sourceLayer ?? '', props(f));
  // The card's facts in the one card shape: its chips, then its summary when there are none.
  const facts = info.chips.length ? info.chips.map((c) => `${c.label}: ${c.value}`) : info.summary ? [info.summary] : [];
  return { kind, key: `${kind}:${[info.title, ...facts].join('|')}`, name: info.title, fact: facts[0], data: f };
};

function place(f: MapGeoJSONFeature): Omit<TapHit, 'under' | 'layer'> | null {
  const p = placeHit(props(f));
  if (!p) return null;
  return { kind: 'place', key: `place:${p.osmId ?? p.id ?? p.name}`, name: p.name, fact: placeKindLabel(p.kind), data: p };
}

/** In the order hits are gathered, which settles ties in ranking and which layer stands for a key. */
export const TAP_SOURCES: TapSource[] = [
  {
    layers: ['waypoints-dot'],
    hit: (f) => {
      const id = Number(props(f).id);
      return { kind: 'waypoint', key: `wp:${id}`, name: text(props(f).note) || 'Marked spot', data: { id } };
    }
  },
  {
    layers: HIKE_MARK_LAYERS,
    hit: (f) => {
      const p = props(f);
      return { kind: 'hike-mark', key: `mark:${text(p.kind)}:${text(p.name)}@${spot(f)}`, name: text(p.name) || 'Waypoint', data: f };
    }
  },
  {
    layers: [EXPLORE_LAYER],
    hit: (f) => ({ kind: 'explore-place', key: landmarkKey(f, text(props(f).kind)), name: text(props(f).name), data: f })
  },
  // Before the base map's landmarks: where both draw one spot, the trailhead's card is the one opened.
  {
    layers: ['trailheads'],
    hit: (f) => {
      const p = props(f);
      const named = { ...f, properties: { name: p.landmark ?? p.name } } as unknown as MapGeoJSONFeature;
      return { kind: 'trailhead', key: landmarkKey(named, 'trailhead'), name: text(p.name), data: f };
    }
  },
  {
    layers: BASE_LANDMARK_LAYERS,
    hit: (f) => {
      const p = props(f);
      const own = text(p.kind) || (f.layer.id.startsWith('peaks') ? 'peak' : 'place');
      const ele = Number(p.ele);
      return {
        kind: landmarkKind(own),
        key: landmarkKey(f, own),
        name: text(p.name) || capitalised(own === 'park-gate' ? 'gate' : own),
        fact: p.ele !== undefined && Number.isFinite(ele) ? `${Math.round(ele)} m` : undefined,
        data: f
      };
    }
  },
  { layers: ['pins'], hit: (f) => route(f, props(f).id, 'route', props(f).title) },
  // A trail line's `name` is its segment's ('Chains bypass'), not the route's.
  { layers: TRAIL_LAYERS, hit: (f) => route(f, props(f).routeId, 'route', '') },
  {
    layers: ['pins-cluster'],
    hit: (f) => ({
      kind: 'cluster',
      key: `cluster:${props(f).cluster_id}`,
      name: `${props(f).point_count} routes`,
      data: { center: lonLat(f) }
    })
  },
  {
    layers: ['hike-day-line'],
    hit: (f) => {
      const p = props(f);
      const day = Number(p.day);
      if (!Number.isFinite(day)) return null;
      const name = p.from && p.to ? `${p.from} to ${p.to}` : `Day ${day}`;
      return { kind: 'hike-day', key: `day:${day}`, name, data: { day } };
    }
  },
  { layers: ['hike-all-line'], hit: (f) => route(f, props(f).routeId, 'hike-all', props(f).name) },
  {
    layers: ['trip-line'],
    hit: (f) => ({ kind: 'trip-day', key: `trip:${props(f).id}`, name: text(props(f).label) || 'Day', data: f })
  },
  // Before its hike's line: the pin is drawn on it.
  {
    layers: ['photo-pins'],
    hit: (f) => {
      const p = props(f);
      const [id, trackId] = [text(p.id), text(p.trackId)];
      return id && trackId ? { kind: 'photo', key: `photo:${id}`, name: 'Photo', data: { id, trackId } } : null;
    }
  },
  {
    layers: ['own-chosen-line', 'own-hikes-line', 'own-routes-line'],
    hit: (f) => ({ kind: props(f).kind === 'route' ? 'own-route' : 'own-hike', key: `line:${props(f).id}`, name: text(props(f).name), data: f }),
    // As thin as the path it follows, so as easy to hit.
    underPx: LINE_PX
  },
  { layers: ['paths', 'paths-bike-only'], hit: plain('path'), underPx: LINE_PX },
  { layers: ['waterways'], hit: plain('waterway'), underPx: LINE_PX },
  { layers: ['cliffs', 'cliffs-teeth'], hit: plain('cliff'), underPx: LINE_PX },
  { layers: PLACE_LABEL_LAYERS, hit: place, nearPx: 0 },
  { layers: ['parks-outline', 'own-places-outline'], hit: place, nearPx: LINE_PX, nearOnly: true },
  {
    layers: ['parks-fill', 'own-places-fill'],
    nearPx: 0,
    hit: (f) => {
      const h = place(f);
      return h && { ...h, fillOnly: true };
    }
  }
];

/** A place's size, so that of nested places the smallest comes first. */
const hectares = (hit: TapHit): number => (hit.kind === 'place' ? ((hit.data as PlaceHit | undefined)?.ha ?? Infinity) : 0);

/**
 * The hits in reach of `point`, one for each layer and key, a source at a time. One query for each box
 * size in use, over every present layer that wants it.
 */
export function gatherHits(
  map: Pick<MapLibreMap, 'getLayer' | 'queryRenderedFeatures'>,
  point: { x: number; y: number },
  sources: TapSource[] = TAP_SOURCES,
  radiusPx: number = TAP_RADIUS_PX
): TapHit[] {
  const reaches = sources.map((s) => ({
    source: s,
    layers: s.layers.filter((id) => map.getLayer(id)),
    under: s.nearOnly ? null : (s.underPx ?? 0),
    near: s.nearPx ?? radiusPx
  }));

  const found = new Map<number, MapGeoJSONFeature[]>();
  const sizes = new Set(reaches.flatMap((r) => [r.under, r.near]).filter((n): n is number => n !== null));
  for (const size of [...sizes].sort((a, b) => a - b)) {
    const layers = reaches.filter((r) => r.under === size || r.near === size).flatMap((r) => r.layers);
    if (!layers.length) continue;
    const { x, y } = point;
    const where: [number, number] | [[number, number], [number, number]] = size
      ? [[x - size, y - size], [x + size, y + size]]
      : [x, y];
    found.set(size, map.queryRenderedFeatures(where, { layers }));
  }

  const gathered = reaches.flatMap((r) => {
    const byKey = new Map<string, TapHit>();
    const add = (size: number | null, under: boolean) => {
      if (size === null) return;
      for (const f of found.get(size) ?? []) {
        if (!r.layers.includes(f.layer.id)) continue;
        const h = r.source.hit(f);
        const id = h && `${f.layer.id} ${h.key}`;
        if (h && !byKey.has(id!)) byKey.set(id!, { ...h, layer: f.layer.id, under });
      }
    };
    add(r.under, true);
    // A source whose near box is no bigger than its under box finds nothing more.
    if (r.under === null || r.near > r.under) add(r.near, false);
    return [...byKey.values()].sort((a, b) => hectares(a) - hectares(b));
  });

  // The base map's unnamed car park at a trailhead says nothing the trailhead does not.
  const atTrailhead = gathered.some((h) => h.kind === 'trailhead');
  const hits = atTrailhead ? gathered.filter((h) => !h.key.startsWith('lm:trailhead@')) : gathered;

  // A route's line carries no name: it takes its pin's.
  const names = new Map(hits.filter((h) => h.name).map((h) => [h.key, h.name]));
  // A place's name under the finger is what was aimed at: the lines beneath it are only near.
  const named = hits.some((h) => h.under && PLACE_LABEL_LAYERS.includes(h.layer));
  return hits.map((h) => ({
    ...h,
    name: h.name || (names.get(h.key) ?? ''),
    under: h.under && !(named && UNDER_A_NAME.includes(h.kind))
  }));
}

const drawnAt = (map: Pick<MapLibreMap, 'getLayer' | 'queryRenderedFeatures'>, point: { x: number; y: number }, layer: string) =>
  !!map.getLayer(layer) && map.queryRenderedFeatures([point.x, point.y], { layers: [layer] }).length > 0;

/**
 * What a tap at `point` means: what is in reach, gathered, then decided in the zoom band the map is at.
 * The open hike (`openHike`, its route id) keeps its own pin from taking a tap on its day lines and
 * marks. An area's wash under the finger is the area's own way in (MapView's wireAreaEvents), and so,
 * on the country view, is a region's box (`regionBoxes`: whether a box takes taps now, below its
 * handover zoom and with no area entered). On either, only what is under the finger answers: a
 * place's fill does not, nor anything only near (R21).
 */
export function decideAt(
  map: Pick<MapLibreMap, 'getLayer' | 'queryRenderedFeatures' | 'getZoom'>,
  point: { x: number; y: number },
  openHike: string | null = null,
  regionBoxes = false
): TapDecision {
  const zoom = map.getZoom();
  const owned = drawnAt(map, point, 'area-fill') || (regionBoxes && zoom < REGION_FROM_ZOOM && drawnAt(map, point, 'region-outline-fill'));
  const hits = yieldToOpenHike(gatherHits(map, point), openHike).filter((h) => !(owned && (h.fillOnly || !h.under)));
  return decideTap(hits, zoomBand(zoom));
}
