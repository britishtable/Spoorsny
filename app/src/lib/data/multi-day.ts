/**
 * Multi-day hikes as the app reads them: the shapes `npm run build:data` writes (scripts/multi-day.ts
 * builds them; docs/superpowers/plans/2026-12-17-multi-day-data-contract.md describes them), and the
 * few words the list, the preview and the page say about them. Nothing here is prose about a hike:
 * only its numbers, its dates and its names, as the data has them.
 */

import { noticeLabel } from './notices';

export interface MultiDayPlace { name: string; lon: number; lat: number }
export interface MultiDaySleep extends MultiDayPlace { kind: string }
export interface MultiDaySource { title: string; url: string }
/** `note` is what the cited page at `url` says about booking, in its own terms. */
export interface MultiDayPermit { who: string; url: string; email?: string; phone?: string; note?: string }

/** A day's distance as a cited page gives it, when that differs from what its line measures. */
export interface DayPublished { distanceM: number; source: MultiDaySource }

/**
 * A closure or restriction on the hike, in the managing body's own words, with the date of the notice
 * that says it: shown before anything else about the hike, and on its row in the list.
 */
export interface MultiDayClosure {
  text: string; source: MultiDaySource; date: string;
  /**
   * The managing body's own word for the hike's state when it is not plainly closed ("Partially
   * open"): the notice is then a restriction, and the hike's row says so rather than "Closure notice".
   */
  status?: string;
}

/** What a cited page says about one day, in its words (a range of distances, say, that is no single figure). */
export interface DayNote { text: string; source: MultiDaySource | null }

export interface DayPart { basis: 'walked' | 'osm' | 'track' | 'approximate'; network?: string; distanceM: number }

export interface MultiDayDay {
  day: number; from: string; to: string; sleep: MultiDaySleep | null;
  distanceM: number; ascentM: number; descentM: number;
  basis: 'mapped' | 'approximate'; parts: DayPart[];
  /**
   * Part of the day is not mapped: its line has a gap, and its distance and climb are those of the
   * mapped stretches only. Absent when the whole day is drawn.
   */
  partial?: true;
  /** The published distance, shown in place of the measured one; null when nothing was published. */
  published: DayPublished | null;
  /** What a cited page says about the day, in its words; null when nothing is said. */
  note: DayNote | null;
}

export interface MultiDayWaypoint {
  name: string; lon: number; lat: number; note: string | null; warning: boolean;
  /** The day whose line passes nearest, and how far along the whole hike that is. */
  day: number; alongM: number;
  /** How far the waypoint lies from the line. */
  offM: number;
}

/** What the list and the purpose read: on routes-index.json. */
export interface MultiDaySummary {
  hike: string; days: number; distanceM: number; ascentM: number;
  /** Nights spent somewhere named: days with a `sleep`. */
  sleeps: number;
  basis: 'walked' | 'osm' | 'approximate'; walked: string | null;
  /** A day has a stretch that is not mapped: the distance and climb are those of what is drawn. Absent otherwise. */
  partial?: true;
  /**
   * Each day's published distance, in order, when every day has one; else null. Never summed: a sum
   * of published figures is not itself a published figure.
   */
  publishedDistancesM: number[] | null;
  /** The kind every night's place shares (`hut`), or null when they differ or there are none. */
  sleepKind: string | null;
  /** A closure or restriction in force by the managing body's notice, or null. */
  closure: MultiDayClosure | null;
}

/** The whole hike: on routes/<id>.json. */
export interface MultiDayHike extends MultiDaySummary {
  name: string; region: string;
  descentM: number;
  dayList: MultiDayDay[];
  waypoints: MultiDayWaypoint[];
  text: string | null;
  sources: MultiDaySource[];
  permits: MultiDayPermit[];
  variants: { text: string; source: MultiDaySource | null } | null;
}

/** A day line as tools/multi-day/build.py writes it, told the route it belongs to by the transform. */
export interface DayFeature {
  type: 'Feature';
  properties: {
    hike: string; day: number; from: string; to: string; sleep: MultiDaySleep | null;
    distanceM: number; ascentM: number; descentM: number;
    basis: 'mapped' | 'approximate'; parts: DayPart[];
    /**
     * Where the line is not known (tools/multi-day/build.py): each the index of a point that the
     * next point does not follow on from. Nothing is drawn or counted between the two.
     */
    gaps?: number[];
    /** Added by the transform: the route entry the hike is, so the map can match a day to the selection. */
    routeId?: string;
  };
  geometry: { type: 'LineString'; coordinates: number[][] };
}
export interface DayCollection { type: 'FeatureCollection'; features: DayFeature[] }

export const km = (m: number): string => `${(m / 1000).toFixed(1)} km`;

/** A day's line as the stretches that are drawn: one, unless the day has gaps. */
export function dayPieces<P>(coords: P[], gaps: number[] | undefined): P[][] {
  const out: P[][] = [];
  let start = 0;
  for (const g of [...(gaps ?? [])].sort((a, b) => a - b)) {
    out.push(coords.slice(start, g + 1));
    start = g + 1;
  }
  out.push(coords.slice(start));
  return out.filter((piece) => piece.length > 1);
}

const PLURAL: Record<string, string> = { hut: 'huts', camp: 'camps', shelter: 'shelters', cave: 'caves' };

/** "3 huts", "1 hut"; "3 nights" when the places differ in kind; nothing for none. */
export function sleepWord(kind: string | null, n: number): string {
  if (n === 0) return '';
  if (kind && PLURAL[kind]) return `${n} ${n === 1 ? kind : PLURAL[kind]}`;
  return `${n} ${n === 1 ? 'night' : 'nights'}`;
}

/** The hike's distance: what its line measures, or each day's published figure, said as published. */
export function hikeDistance(s: Pick<MultiDaySummary, 'distanceM' | 'publishedDistancesM'> & { partial?: boolean }): string {
  if (s.publishedDistancesM) return `${s.publishedDistancesM.map((m) => (m / 1000).toFixed(1)).join(' + ')} km published`;
  // A line with a gap measures less than the hike: the figure is said to be of what is mapped.
  return s.partial ? `${km(s.distanceM)} mapped` : km(s.distanceM);
}

/**
 * A climb: what the line measures from the 30 m elevation model, said as approximate beside a
 * published distance (as the stats strip says it), so a measured figure never passes for a published one.
 */
export function climb(m: number, besidePublished: boolean): string {
  return `↑ ${besidePublished ? '≈' : ''}${Math.round(m).toLocaleString('en-US')} m`;
}

/** The hike's key facts, for the figures under its name: its days, its distance as everywhere else, its climb. */
export function hikeChips(s: MultiDaySummary): { label: string; value: string }[] {
  return [
    { label: 'Days', value: String(s.days) },
    { label: 'Distance', value: hikeDistance(s) },
    { label: 'Climb', value: `≈ ${Math.round(s.ascentM)} m${s.partial ? ' mapped' : ''}` }
  ];
}

/** A list row's line: "4 days · 26.1 km · 3 huts". Published distances are said as published. */
export function hikeLine(s: MultiDaySummary): string {
  const distance = hikeDistance(s);
  return [`${s.days} ${s.days === 1 ? 'day' : 'days'}`, distance, sleepWord(s.sleepKind, s.sleeps)].filter(Boolean).join(' · ');
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * "Closure notice of 27 May 2026": a closure named by the date of the notice that says it, and said to
 * be possibly out of date when that is more than three months ago (src/lib/data/notices.ts).
 */
export function closureLabel(c: MultiDayClosure, today: Date = new Date()): string {
  if (c.status) return `${c.status} · ${noticeLabel({ kind: 'restricted', from: c.date, date: c.date }, today)}`;
  return noticeLabel({ kind: 'closed', from: c.date, date: c.date }, today);
}

/** "walked December 2026" for `2026-12`: the month, never the dates. */
export function walkedLabel(walked: string | null): string | null {
  const m = walked?.match(/^(\d{4})-(\d{2})$/);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `walked ${month} ${m[1]}` : null;
}

/** A day's distance as shown: the published figure, said as such and with its source, else the measured one. */
export function dayDistance(d: Pick<MultiDayDay, 'distanceM' | 'published'> & { partial?: boolean }): { text: string; published: MultiDaySource | null } {
  if (d.published) return { text: `${km(d.published.distanceM)} published`, published: d.published.source };
  return { text: d.partial ? `${km(d.distanceM)} mapped` : km(d.distanceM), published: null };
}

/** How far off the line a waypoint lies, said only when it is well off it (250 m or more). */
export function farFromLine(offM: number): string | null {
  if (offM < 250) return null;
  return offM < 1000 ? `${Math.round(offM / 10) * 10} m from the line` : `${km(offM)} from the line`;
}
