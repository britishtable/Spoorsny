/**
 * A region: one box of the country with its own detailed map.
 *
 * Every region is drawn on the one sparse map of the country (backdrop.ts), and only one
 * region's detail is loaded at a time. tools/tiles/regions.json builds the archives named
 * here. The region changes by moving the map into another one (regionForView), by a tap on
 * its box on the country view (regionTapped), or from the list.
 */
export interface Region {
  id: string;
  label: string;
  bbox: { west: number; south: number; east: number; north: number };
  /**
   * Where the map opens, when that is not the whole bbox. A tile extent framed whole on a
   * portrait phone opens zoomed out past use; this frames the area people walk in.
   */
  focus?: { west: number; south: number; east: number; north: number };
  /**
   * Magnetic declination in degrees, east positive: true = magnetic + declination. The phone's
   * compass reads magnetic north; the map, and every bearing the app gives, is true.
   */
  declination: number;
}

import { writable } from 'svelte/store';
import type { RouteIndexEntry } from '$lib/data/types';
import { REGION_FROM_ZOOM } from './backdrop';
import { routesInArea } from '$lib/data/area-map';

/**
 * Every region the app ships, each with its own archives. Must equal the entries in
 * tools/tiles/regions.json, which builds their archives; a test pins the two.
 */
export const REGIONS: Region[] = [
  // The 133 Table Mountain and peninsula routes plus a ~6 km margin.
  // Declination: 25.2 deg W for 2026 (WMM-2025, online-compass.com's Cape Town table).
  { id: 'cape-town', label: 'Cape Town', bbox: { west: 18.27, south: -34.37, east: 18.51, north: -33.89 }, declination: -25 },
  // The whole Hex River range, for navigating between huts, peaks and passes.
  {
    id: 'hex-river', label: 'Hex River',
    bbox: { west: 19.15, south: -33.75, east: 20.1, north: -33.1 },
    // Waaihoek to Milner and Thomas Hut: the huts and most of the route network.
    focus: { west: 19.27, south: -33.56, east: 19.48, north: -33.41 },
    // About 25 deg W, as the emergency sheet tells hikers with a baseplate compass.
    declination: -25
  },
  // The Stellenbosch, Franschhoek and Du Toits Kloof mountains: Sir Lowry's Pass to Bainskloof. It ends
  // where the Overberg's map begins, so no route is on both.
  {
    id: 'cape-winelands', label: 'Cape Winelands',
    bbox: { west: 18.78, south: -34.15, east: 19.3, north: -33.5 },
    // Every hiking area's wash, Helderberg to Bainskloof, without the empty farmland at the edges.
    focus: { west: 18.8, south: -34.13, east: 19.26, north: -33.55 },
    // About 25 deg W, as for Cape Town 40 km to the west.
    declination: -25
  },
  // The Cederberg from Pakhuis Pass to south of Kromrivier, Algeria to Matjiesrivier.
  {
    id: 'cederberg', label: 'Cederberg',
    bbox: { west: 18.93, south: -32.72, east: 19.45, north: -32.1 },
    // Algeria to Sanddrif and Kromrivier: the central range, where the huts and best-known walks are.
    focus: { west: 19.0, south: -32.6, east: 19.36, north: -32.3 },
    // About 24.5 deg W (WMM-2025 for Clanwilliam), rounded as the other regions are.
    declination: -25
  },
  // The coast and its mountains from Steenbras and Kogelberg to Hermanus, Stanford and De Kelders.
  {
    id: 'overberg', label: 'Overberg',
    bbox: { west: 18.78, south: -34.62, east: 19.7, north: -34.15 },
    // Steenbras to Hangklip and Kleinmond, where most of the guide's walks are. Out to Hermanus as well,
    // a phone opened on mostly sea.
    focus: { west: 18.8, south: -34.39, east: 19.05, north: -34.17 },
    // As for Cape Town and the Winelands beside it, rounded as the other regions are.
    declination: -25
  }
];

export function regionById(id: string): Region {
  const r = REGIONS.find((x) => x.id === id);
  if (!r) throw new Error(`unknown region: ${id}`);
  return r;
}

/** Cape Town: the region the website ships and the app opens on by default. */
export const SHIPPED_REGION: Region = regionById('cape-town');

const STORAGE_KEY = 'kaapspoor.region';

/** The stored id's region, or Cape Town for anything missing or unknown. */
export function readStoredRegion(stored: string | null): Region {
  return REGIONS.find((r) => r.id === stored) ?? SHIPPED_REGION;
}

function initialRegion(): Region {
  try {
    return readStoredRegion(globalThis.localStorage?.getItem(STORAGE_KEY) ?? null);
  } catch {
    return SHIPPED_REGION;
  }
}

/** The region the map shows, remembered on this device. */
export const currentRegion = writable<Region>(initialRegion());
currentRegion.subscribe((r) => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, r.id);
  } catch {
    /* private mode or blocked storage: the choice just isn't remembered */
  }
});

/** Is this coordinate inside the region the build ships tiles for? */
export function isInRegion(
  coords: { lat: number; lon: number },
  region: Region = SHIPPED_REGION
): boolean {
  const { west, south, east, north } = region.bbox;
  return coords.lon >= west && coords.lon <= east && coords.lat >= south && coords.lat <= north;
}

/** The region a point lies in; the shipped region when it lies in none. */
export function regionAt(coords: { lat: number; lon: number }): Region {
  return REGIONS.find((r) => isInRegion(coords, r)) ?? SHIPPED_REGION;
}

/**
 * The routes that belong to a region, which is the set offered while it is up: only that
 * region's detailed map is loaded, so a route beyond the bbox would be a pin on the bare
 * country map. The camera itself is free across the country; moving it into another
 * region brings up that region and its routes.
 *
 * Membership is decided per AREA, not per route. Deciding per route would drop
 * every route with no coordinate at all, and the panel is the only place those
 * can be found -- the map cannot show them by definition. So an area counts as
 * in-region when any of its located routes falls inside the bbox, and then the
 * whole area comes through, unlocated members included.
 *
 * Derived from the region rather than a list of area names on purpose: today
 * this resolves to Table Mountain and the peninsula, but re-cutting the bbox
 * (as Phase 4a did) must not need an edit here to stay true.
 */
export function entriesInRegion(
  entries: RouteIndexEntry[],
  region: Region = SHIPPED_REGION
): RouteIndexEntry[] {
  // The guide's own area, whole: its first level alone ("cape-country") spans several regions.
  const areaKey = (e: RouteIndexEntry) => e.area.join('/');
  const inside = (e: RouteIndexEntry) => !!e.coords && isInRegion(e.coords, region);
  const covered = new Set(entries.filter(inside).map(areaKey));
  // A located route is where it is; an unlocated one goes with its area.
  return entries.filter((e) => (e.coords ? inside(e) : covered.has(areaKey(e))));
}

/**
 * The region an area's routes are in (`prefer` when it has any), or null when none is. A shared `?area=` link names the
 * area alone, and it must open on the area's own map, not on whichever region was last browsed.
 */
export function regionOfArea(entries: RouteIndexEntry[], areaId: string, prefer?: Region): Region | null {
  const has = (r: Region) => routesInArea(entriesInRegion(entries, r), areaId).length > 0;
  // An area on a region border has routes in both: the region on screen keeps it, so tapping it
  // never moves the hiker to the other map.
  if (prefer && has(prefer)) return prefer;
  return REGIONS.find(has) ?? null;
}

/** The region a coordinate falls in, or null outside every region. */
export function regionContaining(lon: number, lat: number): Region | null {
  return REGIONS.find((r) => isInRegion({ lon, lat }, r)) ?? null;
}

/**
 * The region whose map should be up for where the camera has come to rest. Every region is
 * drawn on the one country map and only one region's detail is loaded at a time, so moving
 * the map into another region is what brings that region up; nobody picks it from a list.
 *
 * The current region stays unless the centre has left it for another one: below the zoom a
 * region's own map begins nothing changes, outside every region the last one stays (the list
 * beside the map never empties), and where two regions overlap (the Winelands and the Hex
 * River do) the one already up is kept, so a nudge there cannot flip it back and forth.
 */
export function regionForView(centre: { lon: number; lat: number }, zoom: number, current: Region): Region {
  if (zoom < REGION_FROM_ZOOM) return current;
  if (isInRegion(centre, current)) return current;
  return regionContaining(centre.lon, centre.lat) ?? current;
}

/**
 * Whether moving the map may change the region. Not while something the hiker is using is
 * read from the region up: an entered area, an open route, the line being followed, or the
 * emergency sheet's ways out and shelters. A glance at the next valley must not swap those.
 * Nor while a region picked a moment ago is still being put up.
 */
export function viewMayChangeRegion(s: { enteredArea: boolean; routeOpen: boolean; guiding: boolean; emergency: boolean; switching: boolean }): boolean {
  return !(s.enteredArea || s.routeOpen || s.guiding || s.emergency || s.switching);
}

/** Whether the view is on a region's own map: close enough for it to be drawn, centre in its box. */
export function lookingAtRegion(centre: { lon: number; lat: number }, zoom: number, region: Region): boolean {
  return zoom >= REGION_FROM_ZOOM && isInRegion(centre, region);
}

/**
 * The region a tap on the country view goes to, or null when the tap is not for a region:
 * close in, where the boxes have faded and taps belong to the map; inside an entered area;
 * or when a pin or a marked place under the finger took it. Where boxes overlap (the
 * Winelands and the Hex River do) the one already up is kept, as it is when the map is
 * moved; with neither up, the one whose middle is nearer the tap.
 */
export function regionTapped(
  at: { lon: number; lat: number },
  zoom: number,
  current: Region,
  s: { enteredArea: boolean; taken: boolean }
): Region | null {
  if (zoom >= REGION_FROM_ZOOM || s.enteredArea || s.taken) return null;
  const under = REGIONS.filter((r) => isInRegion(at, r));
  if (under.length === 0) return null;
  if (under.some((r) => r.id === current.id)) return current;
  const far = (r: Region) => Math.hypot((r.bbox.west + r.bbox.east) / 2 - at.lon, (r.bbox.south + r.bbox.north) / 2 - at.lat);
  return under.reduce((a, b) => (far(b) < far(a) ? b : a));
}
