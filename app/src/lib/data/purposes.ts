import { scrambleRange, summariseGrade, type GradeRange } from './grade';
import type { RouteIndexEntry } from './types';
import type { Landmark } from '$lib/map/landmarks';

/**
 * What a reader came for. Adding one: its id here, its entry in PURPOSES, and its view in
 * components/purpose-views.ts (the type there wants one for every id).
 */
export type PurposeId = 'day-hikes' | 'multi-day' | 'scrambles' | 'explore';

export const FULL_RANGE: GradeRange = { lo: 1, hi: 5 };

/**
 * Day hikes' lengths: the walk's (the index's `distanceM`, both ways of a walk there and back), from `fromKm` up
 * to but not `toKm`. Numbered from 1, as the grades are, so a run of them is a range.
 */
export const LENGTH_BANDS: { label: string; fromKm: number; toKm: number | null }[] = [
  { label: 'Under 2 km', fromKm: 0, toKm: 2 },
  { label: '2–5 km', fromKm: 2, toKm: 5 },
  { label: '5–10 km', fromKm: 5, toKm: 10 },
  { label: 'Over 10 km', fromKm: 10, toKm: null }
];
/** Every length: the bands' numbers, first to last. */
export const FULL_LENGTH: GradeRange = { lo: 1, hi: LENGTH_BANDS.length };

export interface PurposeState {
  id: PurposeId | null;
  /** Scrambles' grade range; the full range for any other purpose. */
  grades: GradeRange;
  /** Explore's kinds turned off, sorted; absent for any other purpose. */
  hidden?: string[];
  /** Day hikes' run of length bands (LENGTH_BANDS, numbered from 1); absent is every length. */
  lengths?: GradeRange;
}

export interface PurposeDef {
  id: PurposeId;
  label: string;
  /** Its one line in the picker. */
  blurb: string;
  /** The routes it lists and the map pins, in its order: none for a purpose that lists no routes. */
  routes(entries: RouteIndexEntry[], p: PurposeState): RouteIndexEntry[];
  /**
   * Whether it lists written-up places. Such a purpose's places draw on the map in their own layer
   * over a quieted base map, and its count waits for the landmark files to load.
   */
  listsPlaces: boolean;
  /** The written-up places it lists and the map draws: none for a purpose that lists no places. */
  places(list: Landmark[], p: PurposeState): Landmark[];
  /** The panel's line when it has nothing to show in `where` (a region or an area). */
  empty(where: string, p: PurposeState): string;
  /**
   * What it does to the base map's landmarks: null leaves them as the reader has them; otherwise
   * every kind but those in `keep` is quieted (`peak` stands for the peak layers).
   */
  landmarks: { keep: string[] } | null;
}

/**
 * A path only OpenStreetMap knows that it grades T3 ("demanding mountain hiking") or harder: a scramble
 * by OSM's word alone. Scrambles lists these after the guide's, in a group of their own that the grade
 * range does not narrow, since OSM's scale is not the guide's (the owner, 2026-12-31).
 * They are listed only where the guide has scrambles too.
 */
export const isOsmScramble = (e: Pick<RouteIndexEntry, 'source' | 'difficulty'>): boolean =>
  e.source === 'openstreetmap' && /\bT[3-6]\b/.test(e.difficulty ?? '');

/** A scramble by the guide: a route with a guide scramble grade overlapping the range. OSM's grade plays no part here. */
export function isScramble(e: Pick<RouteIndexEntry, 'grade'>, grades: GradeRange): boolean {
  const g = scrambleRange(e.grade);
  return g !== null && g.lo <= grades.hi && g.hi >= grades.lo;
}

function scrambleRoutes(entries: RouteIndexEntry[], p: PurposeState): RouteIndexEntry[] {
  const key = (e: RouteIndexEntry) => scrambleRange(e.grade)!;
  const guided = entries.some((e) => scrambleRange(e.grade) !== null);
  const byOsm = (e: RouteIndexEntry) => /\bT([3-6])\b/.exec(e.difficulty ?? '')![1];
  return [
    ...entries
      .filter((e) => isScramble(e, p.grades))
      .sort((a, b) => key(a).lo - key(b).lo || key(a).hi - key(b).hi || a.title.localeCompare(b.title)),
    // OSM's own, easiest first; a guide's route is never among them. Only beside the guide's scrambles:
    // where the guide grades nothing, OSM's word alone does not make Scrambles a choice to offer.
    ...entries
      .filter((e) => guided && isOsmScramble(e) && scrambleRange(e.grade) === null)
      .sort((a, b) => byOsm(a).localeCompare(byOsm(b)) || a.title.localeCompare(b.title))
  ];
}

/** A drawn line longer than this is no day's walk, whatever else is known of it. */
export const DAY_HIKE_MAX_M = 25_000;

/**
 * The groups Day hikes lists, in order. The guides with no grade come last and say why: the guide's
 * page gives none (or the crawl found none), so how hard they are is not known.
 */
export type DayHikeGroup = 'guides' | 'paths' | 'ungraded';
export const DAY_HIKE_GROUPS: readonly { id: DayHikeGroup; label: string; note?: string }[] = [
  { id: 'guides', label: 'Written guides' },
  { id: 'paths', label: 'Mapped paths' },
  {
    id: 'ungraded', label: 'Guides with no grade',
    note: 'The guide gives these no grade, so how hard they are is not known. Read the guide before choosing one.'
  }
];

/**
 * Which of Day hikes' groups a route is listed in, or null when it is no day hike. A day hike is
 * an ordinary path a person can walk in a day:
 * - never a multi-day hike, and never a line longer than 25 km;
 * - never a route whose grade reaches 2 ("1/2", "3": only a scramble) or is a climbing letter ("B");
 * - a path only OpenStreetMap knows, unless OSM rates it T3 ("demanding mountain hiking") or harder.
 *   That rating never makes a scramble, and it plays no part for a guide's route: the guide decides;
 * - a guide the guide itself grades 1 on its whole range (Platteklip Gorge), which stays a scramble at
 *   grade 1 too, or 0 ("if kept to the jeep track");
 * - one of the app's own routes only when its whole line is on mapped paths (`basis` 'osm': the
 *   Waaihoek path, the bridle path to Thomas Hut), never a leg that is guessed, part guessed, or a
 *   walked line with no path under it (the owner, 2026-12-24: the Hex River legs stay out);
 * - a guide with no grade of the guide's own (none found, "No Stars", or one read out of its prose),
 *   but in a group apart: it must not sit among the walks known to be easy.
 */
export function dayHikeGroup(
  e: Pick<RouteIndexEntry, 'grade' | 'gradeSource' | 'multiDay' | 'source' | 'difficulty' | 'distanceM' | 'basis'>
): DayHikeGroup | null {
  if (e.multiDay) return null;
  if (e.distanceM !== undefined && e.distanceM > DAY_HIKE_MAX_M) return null;
  const range = scrambleRange(e.grade);
  const level = summariseGrade(e.grade).level ?? '';
  if ((range && range.hi > 1) || /^[A-H]{1,2}$/.test(level)) return null;
  if (e.source === 'openstreetmap') return /\bT[3-6]\b/.test(e.difficulty ?? '') ? null : 'paths';
  if (e.source !== 'mountain-meanders') return e.basis === 'osm' ? 'guides' : null;
  return e.gradeSource === 'label' && (range !== null || level === '0') ? 'guides' : 'ungraded';
}

export const isDayHike = (e: Parameters<typeof dayHikeGroup>[0]): boolean => dayHikeGroup(e) !== null;

const fullLength = (r: GradeRange | undefined): boolean => !r || (r.lo <= FULL_LENGTH.lo && r.hi >= FULL_LENGTH.hi);

/**
 * Whether a route's measured length falls in the run of bands. Every length takes every route; a
 * narrower run leaves out a route with no measured length, which cannot be said to be in it. A line
 * with gaps is at least as long as what is drawn, so only a run with no upper end can hold it.
 */
export function inLength(e: Pick<RouteIndexEntry, 'distanceM' | 'pieces'>, lengths: GradeRange | undefined): boolean {
  if (fullLength(lengths)) return true;
  if (e.distanceM === undefined) return false;
  const to = LENGTH_BANDS[lengths!.hi - 1].toKm;
  if (e.pieces === 'apart' && to !== null) return false;
  return e.distanceM >= LENGTH_BANDS[lengths!.lo - 1].fromKm * 1000 && (to === null || e.distanceM < to * 1000);
}

/** Whether a line with gaps is left out of the run of bands though the whole walk may be in it. */
export function mayBeInLength(e: Pick<RouteIndexEntry, 'distanceM' | 'pieces'>, lengths: GradeRange | undefined): boolean {
  if (e.pieces !== 'apart' || e.distanceM === undefined || inLength(e, lengths)) return false;
  const to = LENGTH_BANDS[lengths!.hi - 1].toKm;
  return to === null || e.distanceM < to * 1000;
}

/** Group by group; in a group of guides those drawn on the map come first; then by name. */
function dayHikeRoutes(entries: RouteIndexEntry[], p: PurposeState): RouteIndexEntry[] {
  const order = DAY_HIKE_GROUPS.map((g) => g.id);
  const rank = (e: RouteIndexEntry) => {
    const group = dayHikeGroup(e)!;
    return order.indexOf(group) * 2 + (group !== 'paths' && !e.hasLine ? 1 : 0);
  };
  return entries
    .filter((e) => isDayHike(e) && inLength(e, p.lengths))
    .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

/** A multi-day hike is a route entry that carries `multiDay` (scripts/multi-day.ts). */
const multiDayRoutes = (entries: RouteIndexEntry[]): RouteIndexEntry[] =>
  entries.filter((e) => e.multiDay).sort((a, b) => a.title.localeCompare(b.title));

export const PURPOSES: PurposeDef[] = [
  {
    // First: it is what most people come for (docs/superpowers/specs/2026-12-24-day-hikes-design.md).
    id: 'day-hikes', label: 'Day hikes', blurb: 'Walks and paths for a day out, by how far you want',
    routes: dayHikeRoutes,
    listsPlaces: false,
    places: () => [],
    empty: (where, p) => (fullLength(p.lengths) ? `No day hikes in ${where} yet.` : `No day hikes of this length in ${where}.`),
    // A day walker wants the parking, the water and the viewpoints: nothing is quieted.
    landmarks: null
  },
  {
    // Its own map (the days, nights and waypoints of the hike opened) is drawn by MapView from the
    // open hike, not from here.
    id: 'multi-day', label: 'Multi-day hikes', blurb: 'Hut-to-hut and overnight routes',
    routes: multiDayRoutes,
    listsPlaces: false,
    places: () => [],
    empty: (where) => `No multi-day hikes in ${where} yet.`,
    // The design's table: huts, camps, water, passes and peaks played up; a shelter is a place to sleep too.
    landmarks: { keep: ['hut', 'shelter', 'camp', 'water', 'pass', 'peak', 'place'] }
  },
  {
    id: 'scrambles', label: 'Scrambles', blurb: 'Graded routes, by how hard you want',
    routes: scrambleRoutes,
    listsPlaces: false,
    places: () => [],
    empty: (where) => `No scrambles at this grade in ${where}.`,
    landmarks: null
  },
  {
    // "Worth exploring" is "something is written about it": every entry in landmarks-<region>.json.
    id: 'explore', label: 'Explore', blurb: 'Places with a story: huts, ruins, caves, wrecks, waterfalls',
    // Route lines and pins are what Explore quiets (the design's table).
    routes: () => [],
    listsPlaces: true,
    places: (list, p) => (p.hidden?.length ? list.filter((l) => !p.hidden!.includes(l.kind)) : list),
    empty: (where, p) => (p.hidden?.length ? `No places of the kinds chosen in ${where}.` : `No places with a write-up in ${where}.`),
    landmarks: { keep: [] }
  }
];

export const EVERYTHING = { label: 'Everything', blurb: 'The whole map' };

export const purposeDef = (id: PurposeId | null): PurposeDef | null => PURPOSES.find((p) => p.id === id) ?? null;

function parseGrades(raw: string | null): GradeRange {
  const m = raw?.match(/^([1-5])(?:-([1-5]))?$/);
  if (!m) return FULL_RANGE;
  const lo = Number(m[1]);
  const hi = m[2] ? Number(m[2]) : lo;
  return lo <= hi ? { lo, hi } : FULL_RANGE;
}

/** Kinds named in the address: lower-case words only, each once, sorted; anything else is dropped. */
function parseHidden(raw: string | null): string[] {
  const kinds = (raw ?? '').split(',').filter((k) => /^[a-z_]+$/.test(k));
  return [...new Set(kinds)].sort();
}

/** A run of length bands from its ends in kilometres ("2-10", "10-" for no upper end); every length otherwise. */
function parseKm(raw: string | null): GradeRange {
  const m = raw?.match(/^(\d+)-(\d*)$/);
  if (!m) return FULL_LENGTH;
  const lo = LENGTH_BANDS.findIndex((b) => b.fromKm === Number(m[1])) + 1;
  const hi = LENGTH_BANDS.findIndex((b) => (m[2] === '' ? b.toKm === null : b.toKm === Number(m[2]))) + 1;
  return lo >= 1 && hi >= lo ? { lo, hi } : FULL_LENGTH;
}

export function purposeFromUrl(url: URL): PurposeState {
  const id = PURPOSES.find((p) => p.id === url.searchParams.get('for'))?.id ?? null;
  if (!id) return { id: null, grades: FULL_RANGE };
  if (id === 'explore') return { id, grades: FULL_RANGE, hidden: parseHidden(url.searchParams.get('hide')) };
  if (id === 'scrambles') return { id, grades: parseGrades(url.searchParams.get('grades')) };
  if (id === 'day-hikes') return { id, grades: FULL_RANGE, lengths: parseKm(url.searchParams.get('km')) };
  return { id, grades: FULL_RANGE };
}

export function homeHref(base: string, at: { area: string | null; purpose: PurposeState }): string {
  const q = new URLSearchParams();
  if (at.area) q.set('area', at.area);
  if (at.purpose.id) {
    q.set('for', at.purpose.id);
    const { lo, hi } = at.purpose.grades;
    if (lo !== FULL_RANGE.lo || hi !== FULL_RANGE.hi) q.set('grades', lo === hi ? String(lo) : `${lo}-${hi}`);
    if (at.purpose.hidden?.length) q.set('hide', at.purpose.hidden.join(','));
    const km = at.purpose.lengths;
    if (km && !fullLength(km)) q.set('km', `${LENGTH_BANDS[km.lo - 1].fromKm}-${LENGTH_BANDS[km.hi - 1].toKm ?? ''}`);
  }
  const query = q.toString();
  return `${base}/${query ? `?${query}` : ''}`;
}

/** The routes the purpose lists and the map pins, in its order; every route, as it came, with none on. */
export function purposeRows(entries: RouteIndexEntry[], p: PurposeState): RouteIndexEntry[] {
  const def = purposeDef(p.id);
  return def ? def.routes(entries, p) : entries;
}

/** The written-up places the purpose lists and the map draws; none with no purpose on. */
export function purposePlaces(list: Landmark[], p: PurposeState): Landmark[] {
  return purposeDef(p.id)?.places(list, p) ?? [];
}

/** All a purpose has in a region, nothing turned off: its routes and its places. */
export function purposeCount(entries: RouteIndexEntry[], id: PurposeId, places: Landmark[] = []): number {
  const p: PurposeState = { id, grades: FULL_RANGE };
  return purposeRows(entries, p).length + purposePlaces(places, p).length;
}

export interface Elsewhere {
  regionId: string;
  regionName: string;
  count: number;
}

/**
 * For each purpose, the other region with the most matches, to offer when the open region has
 * none. The open region is never offered, and a purpose with no matches anywhere else is left out.
 */
export function purposeElsewhere(
  regions: { id: string; label: string; entries: RouteIndexEntry[]; places?: Landmark[] }[],
  openRegionId: string
): Partial<Record<PurposeId, Elsewhere>> {
  const out: Partial<Record<PurposeId, Elsewhere>> = {};
  for (const p of PURPOSES) {
    for (const r of regions) {
      if (r.id === openRegionId) continue;
      const count = purposeCount(r.entries, p.id, r.places);
      const best = out[p.id];
      if (count > 0 && (best === undefined || count > best.count)) out[p.id] = { regionId: r.id, regionName: r.label, count };
    }
  }
  return out;
}

/** One button of a row whose pressed ones are a range: `g` pressed within `full`. */
function toggleInRange(range: GradeRange, g: number, full: GradeRange): GradeRange {
  // Only the buttons there are: anything else leaves the range as it was.
  if (!Number.isInteger(g) || g < full.lo || g > full.hi) return range;
  if (g < range.lo) return { lo: g, hi: range.hi };
  if (g > range.hi) return { lo: range.lo, hi: g };
  if (range.lo === range.hi) return range;
  if (g === range.lo) return { lo: range.lo + 1, hi: range.hi };
  if (g === range.hi) return { lo: range.lo, hi: range.hi - 1 };
  return { lo: g, hi: g };
}

export const toggleGrade = (range: GradeRange, g: number): GradeRange => toggleInRange(range, g, FULL_RANGE);
/**
 * Day hikes' length buttons toggle as Scrambles' grades do, but for the first press: with every
 * length shown, pressing one asks for that length alone, the end ones too ("Under 2 km" pressed
 * means under 2 km, not everything but).
 */
export function toggleLength(range: GradeRange, band: number): GradeRange {
  if (!fullLength(range)) return toggleInRange(range, band, FULL_LENGTH);
  return Number.isInteger(band) && band >= FULL_LENGTH.lo && band <= FULL_LENGTH.hi ? { lo: band, hi: band } : range;
}

export function stepUp(done: RouteIndexEntry[]): GradeRange | null {
  const his = done.map((e) => scrambleRange(e.grade)?.hi).filter((h): h is number => h !== undefined);
  if (his.length === 0) return null;
  const next = Math.max(...his) + 1;
  return next > FULL_RANGE.hi ? null : { lo: next, hi: next };
}
