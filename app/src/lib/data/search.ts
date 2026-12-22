/**
 * One search over everything with a name the app can go to: routes, places (described or only named on the map), areas
 * and regions, in every region. Pure: the caller gathers the lists (search-sources.ts) and
 * acts on a pick. See docs/superpowers/specs/2026-12-15-search-design.md.
 */
import type { PlaceEntry } from '$lib/map/places';

export type SearchResult =
  | { kind: 'area'; id: string; name: string; regionId: string; detail: string }
  | { kind: 'route'; id: string; name: string; regionId: string; detail: string }
  | { kind: 'place'; name: string; regionId: string; detail: string; lon: number; lat: number; placeKind: string; ele?: number; park?: PlaceEntry }
  | { kind: 'region'; id: string; name: string; regionId: string; detail: string };

export interface SearchSources {
  routes: { id: string; title: string; aliases?: string[]; regionId: string; detail: string }[];
  areas: { id: string; name: string; regionId: string; detail: string }[];
  /**
   * Described landmarks, the names on the map, and the parks, forests and gardens (`park`: its
   * write-up, which the map opens instead of a landmark's card); `ele` is a height in metres where
   * the map has one.
   */
  places: { name: string; kind: string; kindLabel: string; lon: number; lat: number; regionId: string; ele?: number; park?: PlaceEntry }[];
  regions: { id: string; label: string }[];
}

export type SearchGroup = { kind: SearchResult['kind']; results: SearchResult[] };

const NOUN: Record<SearchResult['kind'], [string, string]> = {
  area: ['area', 'areas'], route: ['route', 'routes'], place: ['place', 'places'], region: ['region', 'regions']
};
/** The row that opens the rest of a group: "+ 1 more route", "+ 2 more routes". */
export function moreLabel(count: number, kind: SearchResult['kind']): string {
  return `+ ${count} more ${NOUN[kind][count === 1 ? 0 : 1]}`;
}

/** Lower case, no accents, apostrophes dropped, hyphens and other punctuation to spaces, spaces collapsed. */
export function normalise(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const wordsOf = (text: string) => normalise(text).split(' ').filter(Boolean);

/** Every query word starts some word of the name. An empty query matches nothing. */
export function matches(query: string, name: string): boolean {
  const q = wordsOf(query);
  if (!q.length) return false;
  const n = wordsOf(name);
  return q.every((w) => n.some((x) => x.startsWith(w)));
}

/** Groups in the order areas, routes, places, regions; empty groups omitted. */
export function search(query: string, sources: SearchSources, openRegionId: string): SearchGroup[] {
  const q = normalise(query);
  if (!q) return [];
  const label = new Map(sources.regions.map((r) => [r.id, r.label]));
  const elsewhere = (detail: string, regionId: string) =>
    regionId === openRegionId ? detail : [detail, label.get(regionId) ?? regionId].filter(Boolean).join(' · ');
  // Names that start with the text, then the open region, then the alphabet.
  type Hit = { result: SearchResult; starts: boolean };
  const order = (hits: Hit[]) =>
    hits
      .sort(
        (a, b) =>
          Number(b.starts) - Number(a.starts) ||
          Number(b.result.regionId === openRegionId) - Number(a.result.regionId === openRegionId) ||
          a.result.name.localeCompare(b.result.name)
      )
      .map((h) => h.result);
  const starts = (name: string) => normalise(name).startsWith(q);

  const areas: Hit[] = sources.areas
    .filter((a) => matches(query, a.name))
    .map((a) => ({ starts: starts(a.name), result: { kind: 'area', id: a.id, name: a.name, regionId: a.regionId, detail: elsewhere(a.detail, a.regionId) } }));
  const routes: Hit[] = sources.routes.flatMap((r) => {
    const found = [r.title, ...(r.aliases ?? [])].filter((n) => matches(query, n));
    if (!found.length) return [];
    return [{ starts: found.some(starts), result: { kind: 'route' as const, id: r.id, name: r.title, regionId: r.regionId, detail: elsewhere(r.detail, r.regionId) } }];
  });
  const places: Hit[] = sources.places
    // Name and kind together, so "kasteelspoort cave" finds the cave and not the hut.
    .filter((p) => matches(query, `${p.name} ${p.kindLabel}`))
    .map((p) => ({
      starts: starts(p.name),
      result: {
        kind: 'place', name: p.name, regionId: p.regionId, lon: p.lon, lat: p.lat, placeKind: p.kind,
        detail: elsewhere(p.ele ? `${p.kindLabel.toLowerCase()} · ${Math.round(p.ele).toLocaleString('en-US')} m` : p.kindLabel.toLowerCase(), p.regionId),
        ...(p.ele ? { ele: p.ele } : {}),
        ...(p.park ? { park: p.park } : {})
      }
    }));
  const regions: Hit[] = sources.regions
    .filter((r) => matches(query, r.label))
    .map((r) => ({ starts: starts(r.label), result: { kind: 'region', id: r.id, name: r.label, regionId: r.id, detail: r.id === openRegionId ? 'Open now' : 'Region' } }));

  const groups: SearchGroup[] = [
    { kind: 'area', results: order(areas) },
    { kind: 'route', results: order(routes) },
    { kind: 'place', results: order(places) },
    { kind: 'region', results: order(regions) }
  ];
  return groups.filter((g) => g.results.length);
}
