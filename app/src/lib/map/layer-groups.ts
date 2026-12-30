import { writable } from 'svelte/store';

export type GroupId =
  | 'peaks' | 'huts' | 'passes' | 'viewpoints' | 'water' | 'waterfalls' | 'caves' | 'camps' | 'gates' | 'parkGates'
  | 'trailheads' | 'toilets' | 'beacons' | 'history' | 'picnic' | 'food' | 'info' | 'shelters'
  | 'places' | 'trip' | 'myTracks' | 'allRoutes' | 'rivers' | 'cliffs' | 'terrainNames' | 'contours' | 'hillshade';

const poi = (kind: string) => [`pois-${kind}-dot`, `pois-${kind}`];

/** What the Layers sheet turns on and off, by the style layer ids each toggle owns. */
export const LAYER_GROUPS: Record<GroupId, string[]> = {
  peaks: ['peaks-dot-small', 'peaks-dot', 'peaks-headline', 'peaks-major', 'peaks-minor'],
  huts: poi('hut'),
  passes: poi('pass'),
  viewpoints: poi('viewpoint'),
  water: poi('water'),
  waterfalls: poi('waterfall'),
  caves: poi('cave'),
  camps: poi('camp'),
  gates: poi('gate'),
  parkGates: ['landmark-gates'],
  // 'trailheads' is our own sourced ones, added by the page (view/pin-layers), not by the style.
  trailheads: [...poi('trailhead'), 'trailheads'],
  toilets: poi('toilets'),
  beacons: poi('beacon'),
  history: poi('history'),
  picnic: poi('picnic'),
  food: poi('food'),
  info: poi('info'),
  shelters: poi('shelter'),
  places: ['landmark-places'],
  trip: ['trip-line', 'trip-badge', 'trip-label'],
  // Added by the page, not the style (tracks/layer.ts): the hiker's own lines.
  myTracks: ['own-hikes-line', 'own-chosen-casing', 'own-chosen-line', 'own-routes-line', 'my-tracks-marks', 'my-tracks-mark-label'],
  // No style layers of its own: the page turns this toggle into the list of routes drawn faintly.
  allRoutes: [],
  rivers: ['waterways', 'waterways-label'],
  cliffs: ['cliffs', 'cliffs-teeth'],
  terrainNames: ['terrain-names', 'terrain-names-point'],
  contours: ['contours-index', 'contours-intermediate'],
  hillshade: ['hillshade']
};

export type Section = 'Landmarks' | 'More landmarks' | 'Lines' | 'Ground';

/**
 * The Layers sheet's legend: a label, a section, one line on what it shows, and the symbol's
 * look (a CSS sample drawn beside the toggle).
 */
export const GROUP_INFO: Record<GroupId, { label: string; section: Section; help: string; swatch: string }> = {
  peaks: { label: 'Peaks', section: 'Landmarks', help: 'Summits with their names and heights. Tap one to read about it.', swatch: 'icon:peak' },
  huts: { label: 'Huts', section: 'Landmarks', help: 'Mountain huts, refuges and weather shelters. Many are locked or need a permit.', swatch: 'icon:hut' },
  passes: { label: 'Passes and saddles', section: 'Landmarks', help: 'Neks, saddles and road passes.', swatch: 'icon:pass' },
  viewpoints: { label: 'Viewpoints', section: 'Landmarks', help: 'Marked viewpoints and falls lookouts.', swatch: 'icon:viewpoint' },
  water: { label: 'Water', section: 'Landmarks', help: 'Springs, taps and drinking water mapped in OpenStreetMap.', swatch: 'icon:water' },
  waterfalls: { label: 'Waterfalls', section: 'Landmarks', help: 'Waterfalls mapped in OpenStreetMap.', swatch: 'icon:waterfall' },
  caves: { label: 'Caves', section: 'Landmarks', help: 'Cave entrances and overhangs.', swatch: 'icon:cave' },
  camps: { label: 'Campsites', section: 'Landmarks', help: 'Campsites, including kloof campsites that may be closed in season.', swatch: 'icon:camp' },
  trailheads: { label: 'Trailheads', section: 'Landmarks', help: 'Parking and trail starts outside town.', swatch: 'icon:trailhead' },
  toilets: { label: 'Toilets', section: 'Landmarks', help: 'Public toilets outside town.', swatch: 'icon:toilets' },
  beacons: { label: 'Trig beacons', section: 'Landmarks', help: 'Survey beacons, often on summits and ridges: good to check your position by.', swatch: 'icon:beacon' },
  parkGates: { label: 'Park gates', section: 'Landmarks', help: 'The gates a garden, forest or reserve is entered by. Tap one for what it is for.', swatch: 'icon:gate' },
  gates: { label: 'Gates and stiles', section: 'More landmarks', help: 'Farm gates and stiles on paths and tracks, outside town.', swatch: 'icon:gate' },
  history: { label: 'History', section: 'Landmarks', help: 'Ruins, forts, bunkers, cannons, wrecks and old buildings worth finding.', swatch: 'icon:history' },
  picnic: { label: 'Picnic spots', section: 'More landmarks', help: 'Picnic sites, fire pits and braai places.', swatch: 'icon:picnic' },
  food: { label: 'Food and drink', section: 'More landmarks', help: 'Cafés and restaurants.', swatch: 'icon:food' },
  info: { label: 'Information boards', section: 'More landmarks', help: 'Boards and maps at trailheads and junctions.', swatch: 'icon:info' },
  shelters: { label: 'Other shelters', section: 'More landmarks', help: 'Picnic shelters, gazebos and shelters of unknown kind; not huts.', swatch: 'icon:shelter' },
  places: { label: 'Named places', section: 'Landmarks', help: 'Described places with no map point of their own, such as Milner Vlakte.', swatch: 'text:#5a5040' },
  trip: { label: 'My trip', section: 'Lines', help: 'Your planned days, with distance and climb. Tap a day for its notes.', swatch: 'band:#f28c28' },
  myTracks: { label: 'Hikes and routes to follow', section: 'Lines', help: 'The hikes and routes you have switched on. Hikes are green, routes to follow are dotted. Tap one to pick it out.', swatch: 'line:#2f5d4e' },
  allRoutes: { label: 'All routes, faintly', section: 'Lines', help: 'Every route with a line, drawn faintly at any zoom. Solid: follows mapped paths. Dashed: approximate, placed from route descriptions and the terrain.', swatch: 'lines:#7a6e62:#7a6e62' },
  rivers: { label: 'Rivers and streams', section: 'Lines', help: 'Dashed where a stream is seasonal and may be dry.', swatch: 'line:#4a90c8' },
  cliffs: { label: 'Cliffs', section: 'Ground', help: 'Cliff lines. The teeth point downhill, down the face.', swatch: 'line:#5c4f42' },
  terrainNames: { label: 'Kloof and ridge names', section: 'Ground', help: 'Names of kloofs, gorges, valleys and ridges.', swatch: 'text:#8a6a4a' },
  contours: { label: 'Contours', section: 'Ground', help: 'Height lines every 20 m, darker every 100 m.', swatch: 'line:#b08968' },
  hillshade: { label: 'Shading', section: 'Ground', help: 'Relief shading, as if lit from the north-west.', swatch: 'band:#9a9a9a' }
};

export const GROUP_LABELS: Record<GroupId, string> = Object.fromEntries(
  Object.entries(GROUP_INFO).map(([g, i]) => [g, i.label])
) as Record<GroupId, string>;

export type Visibility = Record<GroupId, boolean>;
export const ALL_ON: Visibility = Object.fromEntries(
  Object.keys(LAYER_GROUPS).map((g) => [g, true])
) as Visibility;

/** The extras a hiker turns on: off until then. */
const OFF_BY_DEFAULT: GroupId[] = ['picnic', 'food', 'info', 'shelters', 'gates', 'allRoutes'];

export const DEFAULT_VISIBILITY: Visibility = Object.fromEntries(
  Object.keys(LAYER_GROUPS).map((g) => [g, !OFF_BY_DEFAULT.includes(g as GroupId)])
) as Visibility;

/**
 * The settings version that last changed each group's default. A record saved before it takes the
 * new default once: version 2 turned the extras off, version 3 turned history on. Version 4 replaced
 * the route network toggle with "All routes, faintly", which nobody is switched to: a stored `network`
 * choice is simply not read.
 */
const DEFAULT_SINCE: Partial<Record<GroupId, number>> = { picnic: 2, food: 2, info: 2, shelters: 2, gates: 2, history: 3 };
export const VISIBILITY_VERSION = 4;

const KEY = 'kaapspoor.layers';

/** The stored choice over the defaults, so a group added later starts at its default. */
export function readStoredVisibility(stored: string | null): Visibility {
  try {
    const parsed = stored ? JSON.parse(stored) : {};
    const saved = Number(parsed.v) || 1;
    const out = { ...DEFAULT_VISIBILITY };
    for (const g of Object.keys(DEFAULT_VISIBILITY) as GroupId[]) {
      if (saved < (DEFAULT_SINCE[g] ?? 0)) continue;
      if (typeof parsed[g] === 'boolean') out[g] = parsed[g];
    }
    return out;
  } catch {
    return { ...DEFAULT_VISIBILITY };
  }
}

function initial(): Visibility {
  try {
    return readStoredVisibility(globalThis.localStorage?.getItem(KEY) ?? null);
  } catch {
    return { ...DEFAULT_VISIBILITY };
  }
}

export const layerVisibility = writable<Visibility>(initial());
layerVisibility.subscribe((v) => {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify({ v: VISIBILITY_VERSION, ...v }));
  } catch {
    /* not remembered */
  }
});

type MapLike = {
  getLayer(id: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
};

/** Applies the toggles to the current style. Run on every style load: a new style starts all visible. */
export function applyVisibility(map: MapLike, vis: Visibility): void {
  for (const [group, ids] of Object.entries(LAYER_GROUPS) as [GroupId, string[]][]) {
    for (const id of ids) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis[group] ? 'visible' : 'none');
    }
  }
}
