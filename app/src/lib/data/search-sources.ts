/**
 * The lists the search looks through (search.ts), gathered from what the app already ships:
 * the route index and areas the page has loaded, and each region's landmark file.
 */
import { writable } from 'svelte/store';
import { REGIONS, entriesInRegion, groupOf } from '$lib/map/region';
import { kindLabel } from '$lib/map/landmarks';
import { placeKindLabel, type PlaceEntry } from '$lib/map/places';
import { areaIdOf, routesInArea, routesLabel, type AreaDef } from './area-map';
import { summariseGrade } from './grade';
import { closureLabel } from './multi-day';
import { routeClosure, type Notice } from './notices';
import type { RouteIndexEntry } from './types';
import type { SearchSources } from './search';

/** Every region's routes and areas, set by the home page for the toolbar's search to read. */
export const searchCatalog = writable<{ entries: RouteIndexEntry[]; areas: AreaDef[] }>({ entries: [], areas: [] });

/**
 * Routes and areas as search sources. A route's region is the one whose map covers it, decided
 * as the panel decides it (entriesInRegion: by area, so unlocated routes come along); a route no
 * region covers cannot be gone to and is left out, as is an area with no routes.
 */
/** `notices`: the published notices (data/notices.ts), so a closed route says so in its result. */
export function routeAndAreaSources(
  entries: RouteIndexEntry[], areas: AreaDef[], notices: Notice[] = [], today: Date = new Date()
): Pick<SearchSources, 'routes' | 'areas' | 'regions'> {
  const regionOf = new Map<string, string>();
  const covered: RouteIndexEntry[] = [];
  for (const region of REGIONS) {
    for (const e of entriesInRegion(entries, region)) {
      if (regionOf.has(e.id)) continue;
      regionOf.set(e.id, region.id);
      covered.push(e);
    }
  }
  const area = new Map(areas.map((a) => [a.id, a]));
  const routes = covered.map((e) => {
    const level = summariseGrade(e.grade).level;
    // A hike under a closure notice says so here too, so it never reads as open in the results.
    const closure = e.multiDay?.closure ? closureLabel(e.multiDay.closure) : routeClosure(notices, e.id, today);
    const detail = [area.get(areaIdOf(e))?.name, level ? `grade ${level}` : null, closure].filter(Boolean).join(' · ');
    return { id: e.id, title: e.title, ...(e.aliases ? { aliases: e.aliases } : {}), regionId: regionOf.get(e.id)!, detail };
  });
  const areaSources = areas.flatMap((a) => {
    const inside = routesInArea(covered, a.id);
    if (!inside.length) return [];
    const count = routesLabel(inside.length);
    const parent = a.parent ? area.get(a.parent)?.name : null;
    return [{ id: a.id, name: a.name, regionId: regionOf.get(inside[0].id)!, detail: parent ? `${parent} · ${count}` : count }];
  });
  return { routes, areas: areaSources, regions: REGIONS.map((r) => ({ id: r.id, label: r.label })) };
}

type Place = SearchSources['places'][number];

/** A named place the map shows is the written-up one when it has its name and stands this close. */
const SAME_PLACE_M = 400;
/**
 * Under another name it is the written-up place only on the very spot (the write-up's position
 * is the map's): "Thomas Hut - MCSA" is Thomas Hut, while two caves 8 m apart are two caves.
 */
const SAME_SPOT_M = 5;
const sameName = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
const apart = (a: Place, b: Place) =>
  Math.hypot((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 111_320;

/**
 * Every region's places: the described landmarks, then the names on its map (peaks, kloofs,
 * streams, crags and landmarks with nothing written about them), then the parks, forests and
 * gardens written up (places-<region>.json). A file that cannot be read
 * is skipped: the rest still search.
 */
export async function loadPlaces(fetchFn: typeof fetch, base: string): Promise<SearchSources['places']> {
  const read = async <T = { name: string; kind: string; lon: number; lat: number; ele?: number }>(url: string, key: 'landmarks' | 'names' | 'places'): Promise<T[]> => {
    try {
      const res = await fetchFn(url);
      return res.ok ? ((await res.json())[key] ?? []) : [];
    } catch {
      return [];
    }
  };
  const perRegion = await Promise.all(
    REGIONS.map(async (region) => {
      const [described, named, entries] = await Promise.all([
        read(`${base}/data/landmarks-${region.id}.json`, 'landmarks'),
        read(`${base}/data/map-names-${region.id}.json`, 'names'),
        read<PlaceEntry>(`${base}/data/places-${region.id}.json`, 'places')
      ]);
      const parks = entries.flatMap((e): Place[] =>
        e.centre
          ? [{ name: e.name, kind: e.kind, kindLabel: placeKindLabel(e.kind), lon: e.centre[0], lat: e.centre[1], regionId: region.id, park: e }]
          : []
      );
      const place = (l: { name: string; kind: string; lon: number; lat: number; ele?: number }): Place => ({
        name: l.name, kind: l.kind, kindLabel: kindLabel(l.kind), lon: l.lon, lat: l.lat, regionId: region.id
      });
      const written = described.map(place);
      const onMap = named
        .map((n) => ({ ...place(n), ...(n.ele ? { ele: n.ele } : {}) }))
        .filter(
          (n) =>
            !written.some((w) => {
              const d = apart(w, n);
              return (sameName(w.name, n.name) && d <= SAME_PLACE_M) || (w.kind === n.kind && d <= SAME_SPOT_M);
            })
        );
      return [...written, ...onMap, ...parks];
    })
  );
  // A park written up in both regions of a group (the uKhahlamba park in both Drakensberg halves)
  // is one place: the first region's card is kept.
  const seen = new Set<string>();
  return perRegion.flat().filter((p) => {
    if (!p.park) return true;
    const region = REGIONS.find((r) => r.id === p.regionId)!;
    const key = `${groupOf(region)}|${p.park.osmId ?? p.park.id ?? p.park.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
