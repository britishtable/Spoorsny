import { writable } from 'svelte/store';
import { formatDistance } from './profile';
import { haversineM } from './snap';

/**
 * What the hiker is being guided to: a single point (Navigate here), a trip day they are
 * following (Follow this day), or the line of a hike or of a route to follow (Follow). One at a time: choosing
 * one replaces the other.
 */
export type Guidance =
  | { kind: 'point'; name: string; lon: number; lat: number }
  | { kind: 'day'; id: string; label: string }
  /** A hike's line or a route to follow, from its start to its end or the other way. */
  | { kind: 'track'; id: string; label: string; reverse: boolean };

const KEY = 'kaapspoor.guidance';

/** The colour of the way still to go on the map: apart from the network's own colours. */
export const GUIDE_COLOUR = '#c2410c';

/** Guidance saved on the phone, so following a day survives the app being closed. */
export function readStoredGuidance(raw: string | null): Guidance | null {
  try {
    const g = raw ? JSON.parse(raw) : null;
    if (g?.kind === 'day' && typeof g.id === 'string' && typeof g.label === 'string') return { kind: 'day', id: g.id, label: g.label };
    if (g?.kind === 'track' && typeof g.id === 'string' && typeof g.label === 'string') {
      return { kind: 'track', id: g.id, label: g.label, reverse: g.reverse === true };
    }
    if (g?.kind === 'point' && typeof g.name === 'string' && Number.isFinite(g.lon) && Number.isFinite(g.lat)) {
      return { kind: 'point', name: g.name, lon: g.lon, lat: g.lat };
    }
  } catch {
    /* not JSON */
  }
  return null;
}

function stored(): Guidance | null {
  try {
    return readStoredGuidance(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return null;
  }
}

export const guidance = writable<Guidance | null>(stored());
guidance.subscribe((g) => {
  try {
    if (g) globalThis.localStorage?.setItem(KEY, JSON.stringify(g));
    else globalThis.localStorage?.removeItem(KEY);
  } catch {
    /* not remembered */
  }
});

/**
 * How tall the guidance strip is on screen, 0 while there is none. The strip has the top left of
 * the map; what else sits there (the purpose chip) goes below it by this much.
 */
export const guideStripHeight = writable(0);

/** Where hiking mode's strip ends, in px from the top of the map; 0 without it. */
export const hikeStripBottom = writable(0);

/** Where it would end at its smallest, with every line it may not lose; 0 without it. The buttons below keep clear of that. */
export const hikeStripLeast = writable(0);

/** Whether the Layers list is open: hiking mode's strip then keeps to its one line, above the list. */
export const layersOpen = writable(false);

/** Whether Layers is under the menu, at the map's top left: what else sits there goes below it. */
export const layersLeft = writable(false);

/** How tall hiking mode's bottom bar is, 0 without it: the map's buttons stand on it. */
export const hikeBarHeight = writable(0);

/** Where the map's bottom right buttons begin, in px from its top: what comes down that edge stops above. */
export const mapButtonsTop = writable(Infinity);
/** Where the map toolbar's row of buttons ends, in pixels from the top of the map; 0 without a toolbar. */
export const mapBarBottom = writable(0);

/** Whether the strip leaves the right edge free, for Layers and the map's buttons: on a map too short for them below it. */
export const guideStripAside = writable(false);

/** The first point of a line as drawn, of either kind. */
export function lineStart(g: { type: string; coordinates: unknown }): number[] | null {
  if (g.type === 'LineString') return (g.coordinates as number[][])[0] ?? null;
  if (g.type === 'MultiLineString') return (g.coordinates as number[][][])[0]?.[0] ?? null;
  return null;
}

/** The far end of a line as drawn: of a LineString, or of the last part of a MultiLineString. */
export function lineEnd(g: { type: string; coordinates: unknown }): number[] | null {
  if (g.type === 'LineString') return (g.coordinates as number[][]).at(-1) ?? null;
  if (g.type === 'MultiLineString') return (g.coordinates as number[][][]).at(-1)?.at(-1) ?? null;
  return null;
}

type LL = { lon: number; lat: number };

/** Initial great-circle bearing from a to b, degrees clockwise from true north, 0-360. */
export function bearingDeg(a: LL, b: LL): number {
  const r = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function compassPoint(deg: number): string {
  return POINTS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

/** Distance and bearing from the fix to a point, as the strip shows them. */
export function pointReadout(from: LL, to: LL): { distance: string; bearing: string; deg: number; metres: number } {
  const metres = haversineM([from.lon, from.lat], [to.lon, to.lat]);
  const deg = bearingDeg(from, to);
  // True bearing (from true north). A baseplate compass needs the local declination applied:
  // about 27° west in the Hex, so a compass reads roughly 27° more.
  return { distance: formatDistance(metres), bearing: `${Math.round(deg)}° true ${compassPoint(deg)}`, deg, metres };
}
