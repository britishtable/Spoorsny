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
  /**
   * The height the weather forecast is asked for, in metres: about where the region's huts and
   * high walks are, not its highest peak. Owner's heights for the first five (2026-12-21); the
   * plans' for the rest.
   */
  forecastHeightM: number;
  /**
   * Regions with the same group are one place cut in two for download size (the Drakensberg's
   * halves): listed and counted as one. As in tools/tiles/regions.json.
   */
  group?: string;
}

/** The group a region counts in: its own id when it has none. */
export function groupOf(region: Region): string {
  return region.group ?? region.id;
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
  // Declination: 27.0 deg W (WMM-2025 for 2027.0 at the bbox centre, pygeomag).
  { id: 'cape-town', label: 'Cape Town', bbox: { west: 18.27, south: -34.37, east: 18.51, north: -33.89 }, declination: -27, forecastHeightM: 1000 },
  // The whole Hex River range, for navigating between huts, peaks and passes.
  {
    id: 'hex-river', label: 'Hex River',
    bbox: { west: 19.15, south: -33.75, east: 20.1, north: -33.1 },
    // Waaihoek to Milner and Thomas Hut: the huts and most of the route network.
    focus: { west: 19.27, south: -33.56, east: 19.48, north: -33.41 },
    // 26.9 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -27, forecastHeightM: 1700
  },
  // The Stellenbosch, Franschhoek and Du Toits Kloof mountains: Sir Lowry's Pass to Bainskloof. It ends
  // where the Overberg's map begins, so no route is on both.
  {
    id: 'cape-winelands', label: 'Cape Winelands',
    bbox: { west: 18.78, south: -34.15, east: 19.3, north: -33.5 },
    // Every hiking area's wash, Helderberg to Bainskloof, without the empty farmland at the edges.
    focus: { west: 18.8, south: -34.13, east: 19.26, north: -33.55 },
    // 27.1 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -27, forecastHeightM: 1500
  },
  // The Cederberg from Pakhuis Pass to south of Kromrivier, Algeria to Matjiesrivier.
  {
    id: 'cederberg', label: 'Cederberg',
    bbox: { west: 18.93, south: -32.72, east: 19.45, north: -32.1 },
    // Algeria to Sanddrif and Kromrivier: the central range, where the huts and best-known walks are.
    focus: { west: 19.0, south: -32.6, east: 19.36, north: -32.3 },
    // 25.7 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -26, forecastHeightM: 1700
  },
  // The coast and its mountains from Steenbras and Kogelberg to Hermanus, Stanford and De Kelders.
  {
    id: 'overberg', label: 'Overberg',
    bbox: { west: 18.78, south: -34.62, east: 19.7, north: -34.15 },
    // Steenbras to Hangklip and Kleinmond, where most of the guide's walks are. Out to Hermanus as well,
    // a phone opened on mostly sea.
    focus: { west: 18.8, south: -34.39, east: 19.05, north: -34.17 },
    // 27.5 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -27, forecastHeightM: 900
  },
  // The regions below: declination from WMM-2025 for 2027.0 at the focus centre (pygeomag),
  // rounded to a degree. Their boxes are chosen for their hiking and download size (spec
  // 2026-12-21-four-new-regions-design.md), not from guide routes.
  // The coast and the first mountain range, George to Storms River, with the Otter Trail.
  {
    id: 'garden-route', label: 'Garden Route',
    bbox: { west: 22.35, south: -34.12, east: 24.0, north: -33.75 },
    focus: { west: 22.4, south: -34.12, east: 23.95, north: -33.78 },
    declination: -29, forecastHeightM: 1000
  },
  // The Swartberg from Gamkaskloof to Meiringspoort, Gamkaberg, Calitzdorp and Ladismith.
  {
    id: 'little-karoo', label: 'Little Karoo',
    bbox: { west: 21.2, south: -33.75, east: 22.7, north: -33.25 },
    focus: { west: 21.6, south: -33.6, east: 22.6, north: -33.3 },
    declination: -28, forecastHeightM: 1500
  },
  // Kgaswane above Rustenburg to Hennops and the Cradle: Gauteng's and the North West's range.
  {
    id: 'magaliesberg', label: 'Magaliesberg',
    bbox: { west: 27.1, south: -25.95, east: 28.0, north: -25.6 },
    focus: { west: 27.15, south: -25.9, east: 27.95, north: -25.65 },
    declination: -20, forecastHeightM: 1500
  },
  // Royal Natal and the Amphitheatre to Injisuthi, with the Lesotho plateau behind the edge.
  // Counts with the Southern Drakensberg as one region (group drakensberg in regions.json).
  {
    id: 'drakensberg-north', label: 'Northern Drakensberg',
    bbox: { west: 28.78, south: -29.22, east: 29.62, north: -28.58 },
    focus: { west: 28.8, south: -29.15, east: 29.45, north: -28.6 },
    declination: -26, forecastHeightM: 3000, group: 'drakensberg'
  },
  // Giant's Castle to Bushman's Nek and Sehlabathebe, with the Lesotho plateau behind the edge.
  {
    id: 'drakensberg-south', label: 'Southern Drakensberg',
    bbox: { west: 29.0, south: -29.95, east: 29.85, north: -29.22 },
    focus: { west: 29.1, south: -29.9, east: 29.7, north: -29.25 },
    declination: -27, forecastHeightM: 3000, group: 'drakensberg'
  },
  // Sabie, Graskop, Pilgrim's Rest and the Blyde River Canyon.
  {
    id: 'mpumalanga-escarpment', label: 'Mpumalanga Escarpment',
    bbox: { west: 30.55, south: -25.25, east: 31.05, north: -24.4 },
    focus: { west: 30.6, south: -25.15, east: 31.0, north: -24.5 },
    declination: -20, forecastHeightM: 1700
  },
  // Hogsback, its forests and the Amatola Trail.
  {
    id: 'amathole', label: 'Amathole',
    bbox: { west: 26.75, south: -32.8, east: 27.4, north: -32.45 },
    focus: { west: 26.8, south: -32.75, east: 27.35, north: -32.5 },
    declination: -30, forecastHeightM: 1600
  },
  // West Coast National Park and Postberg, Langebaan, Saldanha and Koeberg.
  {
    id: 'west-coast', label: 'West Coast',
    bbox: { west: 17.85, south: -33.7, east: 18.5, north: -32.95 },
    focus: { west: 17.9, south: -33.25, east: 18.25, north: -32.98 },
    declination: -26, forecastHeightM: 300
  },
  // The Groot Winterhoek Wilderness above Porterville. Where its box overlaps the Hex River's,
  // the Hex (listed first) wins.
  {
    id: 'groot-winterhoek', label: 'Groot Winterhoek',
    bbox: { west: 18.95, south: -33.25, east: 19.4, north: -32.85 },
    focus: { west: 19.0, south: -33.2, east: 19.35, north: -32.9 },
    declination: -26, forecastHeightM: 1500
  },
  // Golden Gate Highlands National Park and Clarens, in the eastern Free State, with Lesotho's
  // Caledon valley south of the river. Its east edge is the Northern Drakensberg's west edge.
  {
    id: 'golden-gate', label: 'Golden Gate',
    bbox: { west: 28.2, south: -28.7, east: 28.78, north: -28.35 },
    // Clarens and its reserve to Glen Reenen, the Brandwag and the whole Ribbok trail.
    focus: { west: 28.38, south: -28.6, east: 28.68, north: -28.44 },
    // 24.7 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -25, forecastHeightM: 2200
  },
  // Durban's reserves and green valleys, from Shongweni and Kloof's gorge to the beachfront and
  // Umhlanga. Its street footpaths are left off the map (tools/tiles/off_street.py).
  {
    id: 'durban', label: 'Durban',
    bbox: { west: 30.65, south: -29.95, east: 31.1, north: -29.65 },
    // Kloof's gorge and Giba Gorge to the beachfront; Shongweni and Umhlanga are a pan away.
    focus: { west: 30.76, south: -29.92, east: 31.06, north: -29.72 },
    // 27.7 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -28, forecastHeightM: 500
  },
  // Gqeberha and its metro: the Van Stadens gorge and Lady's Slipper in the west, Maitland and
  // The Island, the Sardinia Bay coast with the Sacramento Trail, the Baakens valley, Cape Recife,
  // and the Swartkops side up to Kariega. About a third of the box is sea.
  {
    id: 'nelson-mandela-bay', label: 'Nelson Mandela Bay',
    bbox: { west: 25.15, south: -34.1, east: 25.75, north: -33.75 },
    // Van Stadens to Cape Recife, and north to the Aloe Trail above the Swartkops. Kariega, Coega
    // and the open sea are left to panning.
    focus: { west: 25.18, south: -34.06, east: 25.71, north: -33.84 },
    // 30.6 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -31, forecastHeightM: 200
  },
  // Limpopo's escarpment: Haenertsburg and the Iron Crown, the Woodbush and Grootbosch forests
  // with SAFCOL's hut trail, Debengeni, Tzaneen, and the Wolkberg south to the Strydpoort.
  {
    id: 'magoebaskloof', label: 'Magoebaskloof',
    bbox: { west: 29.75, south: -24.2, east: 30.25, north: -23.65 },
    // The hut trail and Debengeni in the north, Haenertsburg, and Serala in the Wolkberg. Tzaneen
    // and the villages on the Polokwane side are a pan away.
    focus: { west: 29.89, south: -24.06, east: 30.14, north: -23.77 },
    // 18.0 deg W (WMM-2025 for 2027.0 at the focus centre).
    declination: -18, forecastHeightM: 1600
  },
  // The KwaZulu-Natal Midlands: Howick and the uMngeni valley, the Karkloof range to Blinkwater,
  // Midmar, Hilton, and Pietermaritzburg with its reserves down to Bisley. East of the two
  // Drakensberg regions and north-west of Durban; it touches none of them.
  {
    id: 'kzn-midlands', label: 'KZN Midlands',
    bbox: { west: 29.95, south: -29.68, east: 30.5, north: -29.2 },
    // Midmar and Howick to Bisley, and up to the Karkloof valley. Blinkwater, the Karkloof range
    // and the farmland towards Mooi River are left to panning.
    focus: { west: 30.13, south: -29.67, east: 30.42, north: -29.38 },
    // 27.0 deg W (WMM-2025 for 2027.0 at the focus centre). The height is about that of the
    // Karkloof and Blinkwater grasslands; Howick is at about 1,050 m and Bisley at 750 m.
    declination: -27, forecastHeightM: 1200
  },
  // KwaZulu-Natal south of Durban's box to the Mtamvuna River: Oribi Gorge with Lake Eland, the
  // Umtamvuna gorge, Vernon Crookes, Mpenjati and the coast towns. It meets Durban along 29.95 S,
  // as far east as the coast goes there. A strip of the Eastern Cape lies past the river, and about
  // a third of the box is sea.
  {
    id: 'kzn-south-coast', label: 'KZN South Coast',
    bbox: { west: 30.1, south: -31.1, east: 31, north: -29.95 },
    // Oribi Gorge and Lake Eland to the Umtamvuna gorge, with the coast from Port Shepstone to Port
    // Edward. Vernon Crookes and the coast up to Amanzimtoti are left to panning.
    focus: { west: 30.13, south: -31.08, east: 30.48, north: -30.66 },
    // 29.0 deg W (WMM-2025 for 2027.0 at the focus centre). The height is about that of the rims of
    // the two gorges; their floors are at 5 m to 150 m and the coast is at sea level.
    declination: -29, forecastHeightM: 400
  },
  // The Eastern Cape coast from the Great Kei mouth past Dwesa-Cwebe, Hole in the Wall and Coffee Bay
  // to just north of Hluleka. Counts with Pondoland as one region (group wild-coast in regions.json).
  // More than a third of the box is sea.
  {
    id: 'wild-coast', label: 'Wild Coast',
    bbox: { west: 28.375, south: -32.7, east: 29.45, north: -31.75 },
    // Dwesa to Hluleka. The coast south-west to the Kei has no mapped trail and is left to panning.
    focus: { west: 28.72, south: -32.31, east: 29.42, north: -31.8 },
    // 30.1 deg W (WMM-2025 for 2027.0 at the focus centre). The walks are between the beach and about
    // 200 m.
    declination: -30, forecastHeightM: 100, group: 'wild-coast'
  },
  // Port St Johns and Silaka to Mbotyi, Waterfall Bluff, Mkhambathi and the Mtentu, up to the KZN
  // South Coast's box, which it meets along 31.10 S and does not overlap.
  {
    id: 'pondoland', label: 'Pondoland',
    bbox: { west: 29.3, south: -31.75, east: 30.2, north: -31.1 },
    focus: { west: 29.45, south: -31.68, east: 30.03, north: -31.22 },
    // 29.6 deg W (WMM-2025 for 2027.0 at the focus centre). The height is about that of the grassland
    // above the sea cliffs.
    declination: -30, forecastHeightM: 100, group: 'wild-coast'
  },
  // The Eastern Cape's Baviaanskloof: Nuwekloof Pass at the Willowmore end to the Kouga Dam and
  // Patensie, between the Baviaanskloof and Kouga mountains, and east to the Cockscomb. Its south
  // edge overlaps the Garden Route's box by 0.01 degree, in the Kouga mountains, and stops short of
  // the Cycad Trail, which that region lists. Willowmore itself (33.30 S) is on the country map.
  {
    id: 'baviaanskloof', label: 'Baviaanskloof',
    bbox: { west: 23.55, south: -33.76, east: 24.9, north: -33.45 },
    // Nuwekloof, Cedar Falls and the Leopard Trail to Studtis, where the named walks are. The
    // reserve's campsites, Komdomo and the Kouga Dam are a pan east.
    focus: { west: 23.6, south: -33.65, east: 24.06, north: -33.47 },
    // 29.3 deg W (WMM-2025 for 2027.0 at the focus centre). The Leopard Trail's mapped path runs
    // from about 720 to 1,180 m and the kloof walks from 515 to 900 m, well under the peaks
    // (Smutsberg, 1,758 m).
    declination: -29, forecastHeightM: 800
  },
  // Limpopo's far north: the Soutpansberg from the Luvhondo hills and Lajuma in the west, past the
  // Sand River gorge, Hanglip above Louis Trichardt and the N1 pass, to Entabeni, Lake Fundudzi,
  // Thathe Vondo and the botanical garden in Thohoyandou. 60 km north of Magoebaskloof's box.
  {
    id: 'soutpansberg', label: 'Soutpansberg',
    bbox: { west: 29.3, south: -23.1, east: 30.5, north: -22.8 },
    // Lajuma to Hanglip and Zvakanaka Farm, where the two listed trails are. Entabeni, Lake Fundudzi
    // and Thohoyandou are a pan east.
    focus: { west: 29.4, south: -23.07, east: 30, north: -22.9 },
    // 16.4 deg W (WMM-2025 for 2027.0 at the focus centre). The farm's walk runs from about 1,200
    // to 1,400 m and Leshiba's plateau is at about the same height; Lajuma is 1,747 m.
    declination: -16, forecastHeightM: 1300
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
