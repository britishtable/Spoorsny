/**
 * "Show details": how many zoom levels sooner (0, Standard, up to MAX_LEAD) landmarks, trail
 * lines, peaks and their names come in; each level is a view twice as wide. The style keeps its
 * own minzooms; this lowers them at runtime with setLayerZoomRange, from the values each style
 * load starts with, so a toggle applies at once and never compounds.
 *
 * The trails archive carries the data that early (classify_pois.py writes each landmark's
 * tippecanoe minzoom TILE_LEAD = MAX_LEAD below its kind's; the profile keeps paths from z9), so
 * every step shows what is there rather than empty tiles. Past 3, a whole region's paths at once
 * get heavy on a phone. Nothing comes in before the region's own map does (REGION_FROM_ZOOM):
 * further out is the country view, where a region is its box and a lone hut would float on it.
 */
import { writable } from 'svelte/store';
import { POI_KINDS } from './style';
import { REGION_FROM_ZOOM } from './backdrop';

/** Zoom levels sooner, 0 to MAX_LEAD. */
export type Detail = number;
export const MAX_LEAD = 3;

/** The layers Sooner moves: every landmark icon and name, the paths (bike lines too) and their names, and peaks. */
export const SOONER_LAYERS: string[] = [
  ...POI_KINDS.flatMap(([kind]) => [`pois-${kind}-dot`, `pois-${kind}`]),
  'paths',
  'paths-bike-only',
  'paths-bike-shared',
  'paths-named',
  'paths-named-all',
  'peaks-dot-small',
  'peaks-dot',
  'peaks-major',
  'peaks-minor',
  'landmark-places'
];

type MapLike = {
  getLayer(id: string): { minzoom?: number; maxzoom?: number } | undefined;
  setLayerZoomRange(id: string, minzoom: number, maxzoom: number): unknown;
};

/** The style's own starting zooms, read on style load before anything is shifted. */
export function minzoomsOf(map: MapLike): Record<string, number> {
  const base: Record<string, number> = {};
  for (const id of SOONER_LAYERS) {
    const min = map.getLayer(id)?.minzoom;
    if (min !== undefined) base[id] = min;
  }
  return base;
}

export function applyDetail(map: MapLike, base: Record<string, number>, detail: Detail): void {
  const lead = Math.min(MAX_LEAD, Math.max(0, Math.round(detail)));
  for (const [id, min] of Object.entries(base)) {
    const layer = map.getLayer(id);
    if (layer) map.setLayerZoomRange(id, Math.max(Math.min(min, REGION_FROM_ZOOM), min - lead), layer.maxzoom ?? 24);
  }
}

const KEY = 'kaapspoor.detail';

export function readStoredDetail(stored: string | null): Detail {
  // The first version stored a two-way choice; its Sooner was two levels.
  if (stored === 'sooner') return 2;
  const n = Number(stored);
  return stored !== null && Number.isInteger(n) && n >= 0 ? Math.min(MAX_LEAD, n) : 0;
}

/** What a step is called in the sheet. */
export const detailLabel = (d: Detail) => (d === 0 ? 'Standard' : d === 1 ? '1 zoom level sooner' : `${d} zoom levels sooner`);

function initial(): Detail {
  try {
    return readStoredDetail(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return 0;
  }
}

export const detail = writable<Detail>(initial());
detail.subscribe((d) => {
  try {
    globalThis.localStorage?.setItem(KEY, String(d));
  } catch {
    /* not remembered */
  }
});
