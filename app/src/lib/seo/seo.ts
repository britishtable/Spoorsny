import { areaIdOf, type AreaDef } from '../data/area-map';
import { humanizeArea } from '../data/areas';
import { slugify } from '../data/ids';
import { LENGTH_WORDS, lengthOf, publishedKm } from '../data/line-words';
import { wholeWalk } from '../data/whole-walk';
import type { RouteContent, RouteIndexEntry } from '../data/types';

/**
 * What a search engine reads: each page's title and description, and the area pages that make
 * every route reachable through plain links. Built once, by scripts/transform.ts, so a route's
 * page, its area's page and the sitemap can never disagree.
 */
export const SITE = 'https://spoorsny.app';
// What it is, in both: another site is called Spoorsny too.
export const HOME_TITLE = 'Spoorsny – Hiking app for South Africa, with trails and offline maps';
export const HOME_DESCRIPTION =
  'Spoorsny is a hiking app for South Africa. Find hikes from Cape Town to the Drakensberg on a detailed trail map, with elevation profiles, offline maps and trail reports from other hikers.';
/** The picture a shared link shows. */
export const SHARE_IMAGE = `${SITE}/icons/icon-512.png`;

/**
 * The pages a search engine may list, by SvelteKit route id: the map, the routes, the areas, the
 * privacy page and the terms of use. Every other page shows only what is on the reader's own phone or account, so it is
 * marked noindex, and so is a page made later until it is named here. robots.txt must not keep a
 * search engine from reading those pages: one it cannot read can still be listed, by its address alone.
 */
const IN_SEARCH = new Set(['/', '/route/[id]', '/area/[id]', '/privacy', '/terms']);
export const inSearch = (routeId: string | null): boolean => routeId !== null && IN_SEARCH.has(routeId);

export interface SeoRegion {
  id: string;
  label: string;
  bbox: { west: number; south: number; east: number; north: number };
}

/** A route's own title and description, and the area page it belongs to. */
export interface RouteSeo {
  title: string;
  description: string;
  /** The area page's id and name; `side` is the part of it the route is filed under (a side of Table Mountain). */
  area: { id: string; name: string; side: string | null };
}

export interface AreaPageRoute { id: string; slug?: string; title: string; distanceKm: string | null; of?: string }

/** One hiking area's page: every route in it, under its sides where it has them. */
export interface AreaPage {
  id: string;
  name: string;
  /** The name as a place: "Silvermine, Cape Town". */
  place: string;
  title: string;
  description: string;
  overview: string;
  count: number;
  groups: { name: string | null; routes: AreaPageRoute[] }[];
}

/** What a list of area pages needs of each. */
export interface AreaLink { id: string; name: string; count: number }

// Guide areas that data/areas.json does not define, where the path's last part is not the name.
const NAMES: Record<string, string> = {
  peninsula: 'Cape Peninsula',
  'other-areas': 'Other areas',
  'cape-country--garden-route-little-karoo': 'Garden Route and Little Karoo'
};
// Names that read as "in the Cederberg", not "in Cederberg".
const WITH_THE = new Set(['Cederberg', 'Overberg', 'Cape Winelands', 'Cape Peninsula', 'Cape Karoo', 'Garden Route and Little Karoo', 'Hex River',
  'Garden Route', 'Little Karoo', 'Magaliesberg', 'Northern Drakensberg', 'Southern Drakensberg', 'Mpumalanga Escarpment',
  'Amathole', 'West Coast', 'Wild Coast', 'Groot Winterhoek']);

/** "the Cederberg", "Cape Town". */
export const withThe = (place: string): string => `${WITH_THE.has(place) ? 'the ' : ''}${place}`;

/** "in Silvermine, Cape Town", "in the Cederberg", "in the Hex River mountains". */
export function inPlace(place: string): string {
  return `in ${withThe(place)}${place === 'Hex River' ? ' mountains' : ''}`;
}

/** "a 2.9 km hike", "an 8.0 km hike", "an 11.4 km hike". */
const aKm = (distance: string) => `${/^(8|11\.|18\.)/.test(distance) ? 'an' : 'a'} ${distance} km`;

interface Filed { id: string; name: string; side: string | null; overview: string }

/** The area page a route is listed on: its top-level area, or the region for a route filed under none. */
function fileUnder(entry: Pick<RouteIndexEntry, 'area'>, areas: AreaDef[], regions: SeoRegion[]): Filed {
  const id = areaIdOf(entry);
  const def = areas.find((a) => a.id === id);
  if (def) {
    const top = (def.parent && areas.find((a) => a.id === def.parent)) || def;
    return { id: top.id, name: top.short, side: top === def ? null : def.short, overview: top.overview };
  }
  const name = regions.find((r) => r.id === id)?.label ?? NAMES[id] ?? humanizeArea(id.split('--').pop() ?? id);
  // The guide's "Cederberg" chapter and the Cederberg region's own routes are one place, so one page.
  const region = regions.find((r) => r.label === name);
  return { id: region?.id ?? id, name, side: null, overview: '' };
}

function regionOf(coords: { lat: number; lon: number } | null, regions: SeoRegion[]): SeoRegion | null {
  if (!coords) return null;
  return regions.find((r) => coords.lon >= r.bbox.west && coords.lon <= r.bbox.east && coords.lat >= r.bbox.south && coords.lat <= r.bbox.north) ?? null;
}

const km = (m: number) => (m / 1000).toFixed(1);

/** "Elephant's Eye Trail" -> "elephants-eye-trail", "Arête" -> "arete". */
const nameSlug = (s: string) => slugify(s.normalize('NFD').replace(/[\u0300-\u036f'’‘]/g, ''));

/**
 * A readable address for each route whose id is an OpenStreetMap number ("osm-way-75481531"), from
 * its name. A guide route's id already reads as words and stays its address.
 *
 * A name used by one route is its slug. A name several routes share ("Contour Path") is never
 * given bare to any of them: each adds its side of the mountain or its area, and where two still
 * match, its OpenStreetMap number. So a slug never moves from one route to another, and none is
 * ever the same as another route's id or slug.
 */
function slugsFor(content: RouteContent[], filed: Map<string, Filed>): Map<string, string> {
  const taken = new Set(content.map((r) => r.id));
  const named = content.filter((r) => r.id.startsWith('osm-') && nameSlug(r.title));
  const count = (slugs: string[]) => { const n = new Map<string, number>(); for (const s of slugs) n.set(s, (n.get(s) ?? 0) + 1); return n; };
  const plain = count(named.map((r) => nameSlug(r.title)));
  const withArea = (r: RouteContent) => `${nameSlug(r.title)}-${nameSlug(filed.get(r.id)!.side ?? filed.get(r.id)!.name)}`;
  const areas = count(named.filter((r) => plain.get(nameSlug(r.title))! > 1).map(withArea));
  const out = new Map<string, string>();
  for (const r of named) {
    const base = nameSlug(r.title);
    const number = r.id.split('-').pop();
    const choices = plain.get(base) === 1 ? [base, withArea(r)] : areas.get(withArea(r)) === 1 ? [withArea(r)] : [];
    const slug = [...choices, `${base}-${number}`].find((s) => !taken.has(s))!;
    taken.add(slug);
    out.set(r.id, slug);
  }
  return out;
}

/** A route's length in its area's list, and what of it that is where it is not the walk's. */
function areaLength(r: RouteContent): Pick<AreaPageRoute, 'distanceKm' | 'of'> {
  if (r.multiDay || !r.lineStats) return { distanceKm: null };
  if (r.publishedLength) return { distanceKm: km(r.publishedLength.distanceM) };
  const of = lengthOf({ pieces: r.lineStats.pieces, shape: r.shape });
  return { distanceKm: km(wholeWalk(r.lineStats, r.shape).distanceM), ...(of ? { of: LENGTH_WORDS[of] } : {}) };
}

const daysOf = (hike: NonNullable<RouteContent['multiDay']>) =>
  // Published distances are each day's, and never summed; a hike with a gap measures less than it is.
  `${hike.days}-day${hike.publishedDistancesM || hike.partial ? '' : `, ${km(hike.distanceM)} km`} hike`;

function routeTitle(name: string, r: RouteContent, place: string): string {
  // Nor does a line drawn in pieces give the walk's distance, unless a source does.
  const kind = r.multiDay ? daysOf(r.multiDay) : r.publishedLength ? `${publishedKm(r.publishedLength)} hike` : r.lineStats && !r.lineStats.pieces ? `${km(wholeWalk(r.lineStats, r.shape).distanceM)} km hike` : 'hike';
  return `${name}: ${kind} ${inPlace(place)} | Spoorsny`;
}

/** "with 111 m of climb"; nothing for a line with no heights, or for one that is flat to the metre. */
const climbOf = (m: number | null, about = '') => (m ? `with ${about}${Math.round(m)} m of climb` : '');

/** What the route is, how long and how much climb, where it starts when the data says, and what the page holds. */
function routeDescription(r: RouteContent, place: string): string {
  const where = inPlace(place);
  const start = r.start ? ` Starts ${r.start}.` : '';
  const holds = `${r.multiDay ? "Each day's map" : 'Map'}, elevation profile and trail reports on Spoorsny.`;
  const say = (what: string, climb: string, then = '') => `${r.title} is ${what} ${where}${climb && `, ${climb}`}.${then}${start} ${holds}`;
  if (r.multiDay) {
    const hike = r.multiDay;
    if (hike.partial) return say(`a ${daysOf(hike)}`, '', ` ${km(hike.distanceM)} km of it is mapped, ${climbOf(hike.ascentM)}.`);
    return say(`a ${daysOf(hike)}`, climbOf(hike.ascentM, hike.publishedDistancesM ? 'about ' : ''));
  }
  // Named "Trail" or not, a scramble in the guide or on alpine ground is no trail to stroll.
  const kind = r.source === 'openstreetmap' && !/alpine/i.test(r.difficulty ?? '') ? 'hiking trail' : 'hike';
  if (!r.lineStats) return `${r.title} is a ${kind} ${where}.${start} Route notes, map and trail reports on Spoorsny.`;
  if (r.publishedLength) return say(`${aKm(km(r.publishedLength.distanceM))} ${kind}`, '');
  const { pieces, ascentM } = r.lineStats;
  const line = `${km(r.lineStats.distanceM)} km`;
  const climb = climbOf(ascentM);
  if (pieces === 'joined') return say(`a ${kind}`, '', ` Its main line is ${line}${climb && ` ${climb}`}, and there are side paths.`);
  if (pieces) return say(`a ${kind}`, '', ` ${line} of it is mapped${climb && `, ${climb}`}.`);
  const walk = wholeWalk(r.lineStats, r.shape);
  return say(`${aKm(km(walk.distanceM))} ${kind}${r.shape === 'out-and-back' ? ' there and back' : ''}`, climbOf(walk.ascentM));
}

/**
 * Every route's title and description, and every area's page.
 *
 * No two routes share a title. Where a name is used twice ("Contour Path") and the distance and
 * area do not already tell the two apart, the side of the mountain is added to the name; where
 * even that is the same, the route's own id is, so a title is never a duplicate by accident.
 */
export function buildSeo(content: RouteContent[], areas: AreaDef[], regions: SeoRegion[]): { routes: Map<string, RouteSeo>; areas: AreaPage[]; slugs: Map<string, string> } {
  const filed = new Map(content.map((r) => [r.id, fileUnder(r, areas, regions)]));
  const slugs = slugsFor(content, filed);
  // An area is in the region most of its located routes are in; its unlocated routes go with it.
  const votes = new Map<string, Map<string, number>>();
  for (const r of content) {
    const region = regionOf(r.coords, regions);
    if (!region) continue;
    const tally = votes.get(filed.get(r.id)!.id) ?? new Map<string, number>();
    tally.set(region.label, (tally.get(region.label) ?? 0) + 1);
    votes.set(filed.get(r.id)!.id, tally);
  }
  const placeOf = (f: Filed): string => {
    const region = [...(votes.get(f.id) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0];
    // "Overberg coast" already says the Overberg.
    return region && !f.name.includes(region) ? `${f.name}, ${region}` : f.name;
  };

  const routes = new Map<string, RouteSeo>();
  for (const r of content) {
    const f = filed.get(r.id)!;
    const place = placeOf(f);
    routes.set(r.id, { title: routeTitle(r.title, r, place), description: routeDescription(r, place), area: { id: f.id, name: f.name, side: f.side } });
  }
  const clashes = () => {
    const byTitle = new Map<string, RouteContent[]>();
    for (const r of content) byTitle.set(routes.get(r.id)!.title, [...(byTitle.get(routes.get(r.id)!.title) ?? []), r]);
    return [...byTitle.values()].filter((group) => group.length > 1);
  };
  for (const group of clashes()) {
    const sides = group.map((r) => filed.get(r.id)!.side);
    if (sides.some((s) => s === null) || new Set(sides).size !== sides.length) continue;
    for (const r of group) routes.get(r.id)!.title = routeTitle(`${r.title} (${filed.get(r.id)!.side})`, r, placeOf(filed.get(r.id)!));
  }
  for (const group of clashes()) {
    for (const r of group) routes.get(r.id)!.title = routeTitle(`${r.title} (${r.id.split('--').pop()})`, r, placeOf(filed.get(r.id)!));
  }

  const pages = new Map<string, AreaPage>();
  const byTitle = (a: AreaPageRoute, b: AreaPageRoute) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  for (const r of content) {
    const f = filed.get(r.id)!;
    let page = pages.get(f.id);
    if (!page) {
      page = { id: f.id, name: f.name, place: placeOf(f), title: '', description: '', overview: f.overview, count: 0, groups: [] };
      pages.set(f.id, page);
    }
    let group = page.groups.find((g) => g.name === f.side);
    if (!group) page.groups.push((group = { name: f.side, routes: [] }));
    group.routes.push({ id: r.id, ...(slugs.has(r.id) ? { slug: slugs.get(r.id) } : {}), title: r.title, ...areaLength(r) });
    page.count++;
  }
  // Areas in the order data/areas.json gives them, then the rest by name; sides in that order too.
  const order = (id: string) => { const i = areas.findIndex((a) => a.id === id); return i < 0 ? areas.length : i; };
  const sideOrder = (name: string | null) => { const i = areas.findIndex((a) => a.short === name); return name === null ? areas.length : i; };
  const list = [...pages.values()].sort((a, b) => order(a.id) - order(b.id) || a.name.localeCompare(b.name));
  for (const page of list) {
    page.groups.sort((a, b) => sideOrder(a.name) - sideOrder(b.name));
    for (const g of page.groups) g.routes.sort(byTitle);
    const n = `${page.count} ${page.count === 1 ? 'route' : 'routes'}`;
    page.title = `Hiking routes ${inPlace(page.place)}: ${n} with maps | Spoorsny`;
    page.description = `${n} ${inPlace(page.place)}, each with a map, an elevation profile where the line is drawn, and trail reports from other hikers on Spoorsny.`;
  }
  return { routes, areas: list, slugs };
}

export const areaLinks = (pages: AreaPage[]): AreaLink[] => pages.map(({ id, name, count }) => ({ id, name, count }));
