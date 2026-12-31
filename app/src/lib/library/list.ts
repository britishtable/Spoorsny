import { currentRouteId } from '$lib/data/former-ids';
import { normalise } from '$lib/data/search';
import type { Hike, Visibility } from '$lib/data/types';
import { hikeName, SHARE_WITH, visibilityOf } from '$lib/journal/store';
import { formatDistance } from '$lib/map/profile';
import { formatDuration } from '$lib/map/trip-progress';
import { trackRegion } from '$lib/tracks/layer';
import { lineFigures, trackFacts, type SavedTrack } from '$lib/tracks/store';
import { figuresOf } from './figures';
import { shapePath } from './shape';
import type { OwnHike } from './store';

/**
 * The Hikes list: what each row says, and how the rows are searched, filtered, grouped, sorted and added
 * up; and what a row of Routes to follow says. Pure: the page gives it the hikes (store.ts) and what they are looked up in, and draws what comes back.
 */

export interface Row {
  id: string;
  title: string;
  /** The hike's own day, YYYY-MM-DD: what the months and the order go by. */
  date: string | null;
  /** That day as it is read: "21 Dec 2026". */
  day: string;
  /** "11.2 km · 640 m · 3 h 50"; '' for a hike with none. */
  figures: string;
  /** "Cederberg · Friends · 6 photos" */
  about: string;
  /** Null when it is in none. */
  region: string | null;
  regionLabel: string;
  year: number | null;
  /** 0 when not known, as is `climbM`. */
  km: number;
  climbM: number;
  photos: number;
  visibility: Visibility;
  /** Its line is drawn on the map. */
  onMap: boolean;
  hasLine: boolean;
  /** It has a line whose points are still to download: there is no shape to draw yet. */
  waiting: boolean;
  /** The line's small drawing (shape.ts), as an SVG path. */
  shape: string | null;
  /** All that the search looks in, as `normalise` has it. */
  search: string;
}
export interface Filters { text: string; year: number | null; region: string | null; photos: boolean; visibility: Visibility | null }
export type GroupBy = 'date' | 'area';
export type SortBy = 'newest' | 'longest' | 'climb';
export interface Group { key: string; heading: string; note: string; rows: Row[] }

/** What a hike's names and photos are looked up in. */
export interface RowContext {
  routeTitle: (id: string) => string | null;
  /** The id of the region a route is in. */
  routeRegion: (id: string) => string | null;
  regionLabel: (id: string) => string;
  photos: (hikeId: string) => number;
}

const NO_DATE = 'No date';
const ELSEWHERE = 'Elsewhere';

// A hike's day is a day and no instant: read and said in one zone, so that no phone's own zone moves it.
const dayFmt = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** A day that is none, as an edited backup can carry, is said as it stands (`raw`). */
function said(fmt: Intl.DateTimeFormat, date: string, raw = date): string {
  const at = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(at.getTime()) ? raw : fmt.format(at);
}

const metres = (m: number): string => `${Math.round(m).toLocaleString('en-US')} m`;
const counted = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
const joined = (parts: (string | null)[]): string => parts.filter(Boolean).join(' · ');

/** How long a hike took, as its page says it: from its start to its finish. One that says neither takes its line's. */
export function timeOf({ hike, line }: OwnHike): string | null {
  const ms = hike.startedAt === null || hike.finishedAt === null ? NaN : Date.parse(hike.finishedAt) - Date.parse(hike.startedAt);
  if (ms > 0) return formatDuration(ms / 1000);
  const elapsedS = hike.summary?.actual.elapsedS ?? 0;
  return line ? trackFacts(line).time : elapsedS > 0 ? formatDuration(elapsedS) : null;
}

/** The hike's own, read afresh from its line where an older build may have measured it. */
function figuresFor({ hike, line }: OwnHike): { distanceM: number | null; ascentM: number | null; time: string | null } {
  const { distanceM, ascentM } = line ? lineFigures(line) : figuresOf(hike);
  return { distanceM, ascentM, time: timeOf({ hike, line }) };
}

/** As the hike's own page is headed: by its route's name, else its own. */
export function titleOf(hike: Hike, routeName: string | null): string {
  return routeName ?? hikeName(hike);
}

const shapes = new WeakMap<object, string | null>();
/** A line's shape, made once for the points it has: the rows are made again at every change to any hike. */
function shapeOf(segments: SavedTrack['segments']): string | null {
  let shape = shapes.get(segments);
  if (shape === undefined) shapes.set(segments, (shape = shapePath(segments)));
  return shape;
}

/** A hike's day as it is read: "21 Dec 2026". */
export const dayOf = (date: string | null): string => (date === null ? NO_DATE : said(dayFmt, date));

export function rowOf(h: OwnHike, ctx: RowContext): Row {
  const { hike, line } = h;
  const routeId = hike.routeId === null ? null : currentRouteId(hike.routeId);
  const routeName = routeId === null ? null : ctx.routeTitle(routeId);
  const region = (routeId === null ? null : ctx.routeRegion(routeId)) ?? (line ? (trackRegion(line)?.id ?? null) : null);
  const regionLabel = region === null ? '' : ctx.regionLabel(region);
  const { distanceM, ascentM, time } = figuresFor(h);
  const photos = ctx.photos(hike.id);
  const visibility = visibilityOf(hike);
  const waiting = line?.needsFile === true;
  return {
    id: hike.id,
    title: titleOf(hike, routeName),
    date: hike.date,
    day: dayOf(hike.date),
    figures: joined([distanceM === null ? null : formatDistance(distanceM), ascentM === null ? null : metres(ascentM), time]),
    about: joined([regionLabel, visibility === 'PRIVATE' ? 'Only you' : SHARE_WITH[visibility], photos > 0 ? counted(photos, 'photo') : null]),
    region,
    regionLabel,
    year: hike.date === null ? null : Number(hike.date.slice(0, 4)),
    km: (distanceM ?? 0) / 1000,
    climbM: ascentM ?? 0,
    photos,
    visibility,
    onMap: line?.visible ?? false,
    hasLine: line !== null,
    waiting,
    shape: line && !waiting ? shapeOf(line.segments) : null,
    search: normalise([hike.title, routeName, regionLabel, hike.description, hike.notes].filter(Boolean).join(' '))
  };
}

/** What a route to follow comes to: it has no day, and nobody but the hiker sees it. */
export interface RouteRow {
  /** "11.2 km · 640 m · 3 h 50", the time for a file that has times, and that it is still downloading. */
  says: string;
  /** Its points are still to download. */
  waiting: boolean;
  shape: string | null;
}

export function routeRowOf(t: SavedTrack): RouteRow {
  const { distanceM, ascentM } = lineFigures(t);
  const waiting = t.needsFile === true;
  return {
    says: joined([formatDistance(distanceM), ascentM === null ? null : metres(ascentM), trackFacts(t).time, waiting ? 'Downloading…' : null]),
    waiting,
    shape: waiting ? null : shapeOf(t.segments)
  };
}

/** The rows that are all that is asked. Every word of the text must start a word of the row's, as in the app's own search. */
export function filter(rows: Row[], f: Filters): Row[] {
  const words = normalise(f.text).split(' ').filter(Boolean);
  return rows.filter((r) =>
    (f.year === null || r.year === f.year) &&
    (f.region === null || r.region === f.region) &&
    (!f.photos || r.photos > 0) &&
    (f.visibility === null || r.visibility === f.visibility) &&
    words.every((w) => ` ${r.search}`.includes(` ${w}`))
  );
}

const sum = (rows: Row[], of: (r: Row) => number): number => rows.reduce((n, r) => n + of(r), 0);

/** "2 hikes · 19.6 km": a hike with no figures only counts. Whole kilometres from a hundred up. */
function countAndDistance(rows: Row[]): string {
  const km = sum(rows, (r) => r.km);
  const distance = km < 100 ? formatDistance(km * 1000) : `${Math.round(km).toLocaleString('en-US')} km`;
  return joined([counted(rows.length, 'hike'), km > 0 ? distance : null]);
}

/** "23 hikes · 214 km · 11,480 m climbed" */
export function totals(rows: Row[]): string {
  const climbM = sum(rows, (r) => r.climbM);
  return joined([countAndDistance(rows), climbM > 0 ? `${metres(climbM)} climbed` : null]);
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Rows that compare the same keep the order they came in. No date sorts as the oldest. */
const ORDER: Record<SortBy, (a: Row, b: Row) => number> = {
  newest: (a, b) => byText(b.date ?? '', a.date ?? ''),
  longest: (a, b) => b.km - a.km,
  climb: (a, b) => b.climbM - a.climbM
};

/** The rows by a key of theirs; '' for those with none. */
function gathered(rows: Row[], keyOf: (r: Row) => string): [string, Row[]][] {
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    const key = keyOf(r);
    const same = by.get(key);
    if (same) same.push(r);
    else by.set(key, [r]);
  }
  return [...by];
}

/** Regions with the most hikes first, then by name; the rows in none last. */
function byRegion(rows: Row[]): [string, Row[]][] {
  return gathered(rows, (r) => r.region ?? '').sort(([a, x], [b, y]) =>
    Number(a === '') - Number(b === '') || y.length - x.length || x[0].regionLabel.localeCompare(y[0].regionLabel));
}

/** By month, the newest first and those of no date last; or by region. `sort` is the order within each. */
export function group(rows: Row[], by: GroupBy, sort: SortBy): Group[] {
  const groups = by === 'area'
    ? byRegion(rows)
    : gathered(rows, (r) => r.date?.slice(0, 7) ?? '').sort(([a], [b]) => byText(b, a));
  return groups.map(([key, of]) => ({
    key: key || 'none',
    heading: by === 'area' ? of[0].regionLabel || ELSEWHERE : key ? said(monthFmt, `${key}-01`, key) : NO_DATE,
    note: countAndDistance(of),
    rows: of.sort(ORDER[sort])
  }));
}

/** The years there are hikes of, newest first. */
export function years(rows: Row[]): number[] {
  return [...new Set(rows.flatMap((r) => (r.year === null ? [] : [r.year])))].sort((a, b) => b - a);
}

/** The regions there are hikes in, in the order the groups have. */
export function regions(rows: Row[]): { id: string; label: string }[] {
  return byRegion(rows).filter(([id]) => id !== '').map(([id, of]) => ({ id, label: of[0].regionLabel }));
}
