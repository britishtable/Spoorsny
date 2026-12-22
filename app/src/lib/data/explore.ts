/**
 * Explore: the places something is written about (data/landmarks-<region>.json), as a list grouped
 * by kind. "Worth exploring" means "has a write-up", the one signal the app has that is not
 * somebody's taste (the purposes design, 2026-12-16).
 */
import { inRing } from '$lib/map/area-at';
import type { Landmark } from '$lib/map/landmarks';
import type { PlaceEntry } from '$lib/map/places';

/**
 * The kinds in list order: history first (the design), then the places people go out of their way
 * for, then the high points and ways through, then what is mostly a name on the ground.
 */
export const EXPLORE_KIND_ORDER = [
  'history', 'cave', 'waterfall', 'rock', 'viewpoint', 'hut', 'shelter', 'camp', 'peak', 'pass', 'saddle',
  'kloof', 'river', 'stream', 'cliff', 'ridge', 'range', 'place', 'water', 'beacon', 'trailhead',
  'picnic', 'food', 'info', 'park-gate', 'gate', 'toilets'
];

const PLURAL: Record<string, string> = {
  history: 'History', cave: 'Caves', waterfall: 'Waterfalls', rock: 'Rock formations', viewpoint: 'Viewpoints', hut: 'Huts',
  shelter: 'Shelters', camp: 'Campsites', peak: 'Peaks', pass: 'Passes', saddle: 'Saddles', kloof: 'Kloofs',
  river: 'Rivers', stream: 'Streams', cliff: 'Cliffs', ridge: 'Ridges', range: 'Mountain ranges',
  place: 'Named places', water: 'Water', beacon: 'Trig beacons', trailhead: 'Trailheads', picnic: 'Picnic spots',
  food: 'Food and drink', info: 'Information boards', 'park-gate': 'Park gates', gate: 'Gates', toilets: 'Toilets'
};

/** A kind's name for a group of them: "Caves", "History"; "Other places" for one with none. */
export const kindPlural = (kind: string): string => PLURAL[kind] ?? 'Other places';

const rank = (kind: string) => {
  const i = EXPLORE_KIND_ORDER.indexOf(kind);
  return i < 0 ? EXPLORE_KIND_ORDER.length : i;
};

/** Metres between two points, near enough for ordering by distance. */
function metres(a: [number, number], b: { lon: number; lat: number }): number {
  const k = Math.PI / 180;
  const x = (b.lon - a[0]) * k * Math.cos(((a[1] + b.lat) / 2) * k);
  return Math.hypot(x, (b.lat - a[1]) * k) * 6371008.8;
}

/** A row of Explore's list: a write-up, or a park, forest or garden standing as one (`park`). */
export type ListedPlace = Landmark & { park?: PlaceEntry };

export interface PlaceGroup {
  kind: string;
  label: string;
  places: ListedPlace[];
}

/** The parks, forests and gardens as list rows, by name; one with nowhere to go to is left out. */
export function parkRows(entries: PlaceEntry[]): ListedPlace[] {
  return entries
    .flatMap((e): ListedPlace[] =>
      e.centre ? [{ name: e.name, kind: e.kind, lon: e.centre[0], lat: e.centre[1], text: e.about, sources: e.sources, park: e }] : []
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Each place once: two points with the same name and the same words (one place marked twice on the
 * map, say its history and its viewpoint) are one row, the first. Both stay on the map.
 */
export function listedOnce(places: Landmark[]): Landmark[] {
  const seen = new Set<string>();
  return places.filter((p) => {
    const key = `${p.name}\u0000${p.text}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The parks, forests and gardens first, as given (parkRows), under "Places"; then the places by
 * kind, in EXPLORE_KIND_ORDER, nearest `centre` first within a kind, then by name; each place once.
 */
export function exploreGroups(places: Landmark[], centre: [number, number], parks: ListedPlace[] = []): PlaceGroup[] {
  const byKind = new Map<string, Landmark[]>();
  for (const p of listedOnce(places)) byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), p]);
  const byPlace = [...byKind.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([kind, list]) => ({
      kind,
      label: kindPlural(kind),
      places: list
        .map((p) => ({ p, d: metres(centre, p) }))
        .sort((a, b) => a.d - b.d || a.p.name.localeCompare(b.p.name))
        .map((x) => x.p)
    }));
  // Not a landmark kind, so its key cannot meet one ('place' is the named places').
  return parks.length ? [{ kind: 'parks', label: 'Places', places: parks }, ...byPlace] : byPlace;
}

/** The places inside any of the rings: what an entered area holds, when its things are not filed under it. */
export function placesInShape(places: Landmark[], rings: number[][][]): Landmark[] {
  return places.filter((p) => rings.some((r) => inRing([p.lon, p.lat], r)));
}

/**
 * The places an entered area lists, and the area the list is headed with: those inside its shape;
 * null while the write-ups or shapes are on their way; the region's, under the region's name, when
 * the shapes could not be read, rather than waiting for ever.
 */
export function areaPlaces<A>(
  places: Landmark[] | null, area: A | null, rings: number[][][] | null, shapesFailed: boolean
): { places: Landmark[] | null; area: A | null } {
  if (!area) return { places, area: null };
  if (shapesFailed && !rings) return { places, area: null };
  return { places: places && rings ? placesInShape(places, rings) : null, area };
}

/** The area shapes (areas.geojson), asked for twice before giving up with null. */
export async function readAreaShapes<T>(url: string, get: typeof fetch = fetch): Promise<T | null> {
  for (let i = 0; i < 2; i++) {
    try {
      const res = await get(url);
      if (res.ok) return (await res.json()) as T;
    } catch {
      // Asked again below, once.
    }
  }
  return null;
}

/** The middle of the rings' extent, or null for none. */
export function shapeCentre(rings: number[][][]): [number, number] | null {
  const pts = rings.flat();
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** A kind turned off, or back on: the kinds hidden, sorted, so the address is the same either way round. */
export function toggleKind(hidden: string[], kind: string): string[] {
  return (hidden.includes(kind) ? hidden.filter((k) => k !== kind) : [...hidden, kind]).sort();
}

// Short words a full stop follows without ending the sentence: "St. James", "c. 1890".
const ABBREVIATION = /(?:^|\s)(?:St|Mt|Dr|Mr|Mrs|No|c|ca|approx)\.$/;

/** The write-up's first sentence, for a list row: the rest is on the card. */
export function firstSentence(text: string): string {
  const t = text.trim();
  const end = /[.!?](?=\s+\S)/g;
  let m: RegExpExecArray | null;
  while ((m = end.exec(t))) {
    const head = t.slice(0, m.index + 1);
    if (!ABBREVIATION.test(head)) return head;
  }
  return t;
}

/** One list out of each region's file; one that cannot be read is an empty list. */
async function perRegion<T>(fetchFn: typeof fetch, base: string, regionIds: string[], file: string, key: string): Promise<Record<string, T[]>> {
  const lists = await Promise.all(
    regionIds.map(async (id) => {
      try {
        const res = await fetchFn(`${base}/data/${file}-${id}.json`);
        return res.ok ? (((await res.json())[key] ?? []) as T[]) : [];
      } catch {
        return [];
      }
    })
  );
  return Object.fromEntries(regionIds.map((id, i) => [id, lists[i]]));
}

/** Every region's write-ups, read from the files the app ships. */
export const loadWriteUps = (fetchFn: typeof fetch, base: string, regionIds: string[]) =>
  perRegion<Landmark>(fetchFn, base, regionIds, 'landmarks', 'landmarks');

/** Every region's parks, forests and gardens (places-<region>.json). */
export const loadParks = (fetchFn: typeof fetch, base: string, regionIds: string[]) =>
  perRegion<PlaceEntry>(fetchFn, base, regionIds, 'places', 'places');
