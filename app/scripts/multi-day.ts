/**
 * Multi-day hikes as route entries. Each hike in data/multi-day-<region>.json, with its day lines from
 * data/multi-day-<region>.geojson (tools/multi-day/build.py), becomes a route like any other: its own
 * entry, or, when it names the `route` it is, that entry with the hike's facts added. Either way the
 * entry carries `multiDay`: a summary on the index (for the list and the purpose), the whole hike on
 * the content (for the page). See docs/superpowers/specs/2026-12-16-purposes-and-multi-day-design.md
 * and docs/superpowers/plans/2026-12-17-multi-day-data-contract.md.
 */
import type { FeatureCollection, Polygon } from 'geojson';
import type { RouteContent, RouteIndexEntry } from '../src/lib/data/types';
import { totalDistanceM, type Point3 } from '../src/lib/map/profile';
import { areaNamesOf, areaPathAt, midpoint, type TrailLine } from './trails';

import type {
  DayCollection, DayFeature, DayNote, DayPublished, MultiDayClosure, MultiDayDay, MultiDayHike, MultiDayPermit, MultiDayPlace, MultiDaySleep,
  MultiDaySource, MultiDaySummary, MultiDayWaypoint
} from '../src/lib/data/multi-day';

// The shapes the app reads live in src/lib/data/multi-day.ts; re-exported for the build's own callers.
export type {
  DayCollection, DayFeature, DayNote, DayPart, MultiDayClosure, DayPublished, MultiDayDay, MultiDayHike, MultiDayPlace, MultiDaySleep, MultiDaySource,
  MultiDaySummary, MultiDayWaypoint
} from '../src/lib/data/multi-day';

/** One hike as hand-kept in data/multi-day-<region>.json. */
export interface MultiDayHikeSpec {
  id: string;
  name: string;
  basis: 'walked' | 'osm' | 'approximate';
  walked?: string;
  route?: string;
  line: unknown[];
  /** `published`: the day's distance as a cited page gives it (only a figure that page states). */
  /** `note`: what a cited page says about the day, in its words (a range of distances it gives, say). */
  days: { from: MultiDayPlace; to: MultiDayPlace; sleep: MultiDaySleep | null; published?: DayPublished; note?: DayNote }[];
  waypoints: { name: string; lon: number; lat: number; note?: string; warning?: boolean }[];
  text?: string;
  sources?: MultiDaySource[];
  permits?: MultiDayPermit[];
  variants?: { text: string; source: MultiDaySource | null };
  /** A closure or restriction, in the managing body's words, with its notice's date. */
  closure?: MultiDayClosure;
  /**
   * Route entries that are this hike under another name (OSM's day relations, a second relation of
   * the same trail): taken off the list, lines and all, so the hike is listed once.
   */
  folds?: string[];
}
export interface MultiDayFile { region: string; hikes: MultiDayHikeSpec[] }

export interface MultiDayInput { regionId: string; file: MultiDayFile; days: DayCollection }

const flat = (c: number[]): Point3 => [c[0], c[1]];
const gapM = (a: number[], b: number[]) => totalDistanceM([flat(a), flat(b)]);

/** The days' lines joined into one, each join point once. */
export function joinDays(days: DayFeature[]): number[][] {
  const out: number[][] = [];
  for (const d of days) {
    const c = d.geometry.coordinates;
    out.push(...(out.length && gapM(out[out.length - 1], c[0]) < 1 ? c.slice(1) : c));
  }
  return out;
}

/** Each waypoint placed on the nearest day line, in walking order. */
export function placeWaypoints(spec: MultiDayHikeSpec, days: DayFeature[]): MultiDayWaypoint[] {
  const placed = spec.waypoints.map((w, order) => {
    let best = { off: Infinity, day: 0, along: 0 };
    let before = 0;
    for (const d of days) {
      const c = d.geometry.coordinates;
      const gaps = new Set(d.properties.gaps ?? []);
      let walked = before;
      for (let i = 0; i < c.length; i++) {
        // Nothing is counted across a gap in the line.
        if (i > 0 && !gaps.has(i - 1)) walked += gapM(c[i - 1], c[i]);
        const off = gapM(c[i], [w.lon, w.lat]);
        if (off < best.off) best = { off, day: d.properties.day, along: walked };
      }
      before = walked;
    }
    return {
      order,
      w: {
        name: w.name, lon: w.lon, lat: w.lat, note: w.note ?? null, warning: w.warning === true,
        day: best.day, alongM: Math.round(best.along), offM: Math.round(best.off)
      }
    };
  });
  return placed.sort((a, b) => a.w.alongM - b.w.alongM || a.order - b.order).map((p) => p.w);
}

export function hikeOf(regionId: string, spec: MultiDayHikeSpec, days: DayFeature[]): MultiDayHike {
  if (days.length !== spec.days.length) {
    throw new Error(`multi-day ${spec.id}: ${spec.days.length} days in the file, ${days.length} built; run tools/multi-day/build.py`);
  }
  // The night's place as the file names it: the hand-kept spec, not its copy on the built line.
  const dayList: MultiDayDay[] = days.map(({ properties: p }, i) => ({
    day: p.day, from: p.from, to: p.to, sleep: spec.days[i].sleep, distanceM: p.distanceM, ascentM: p.ascentM,
    descentM: p.descentM, basis: p.basis, parts: p.parts, ...(p.gaps?.length ? { partial: true as const } : {}),
    published: spec.days[i].published ?? null,
    note: spec.days[i].note ?? null
  }));
  const sum = (k: 'distanceM' | 'ascentM' | 'descentM') => dayList.reduce((a, d) => a + d[k], 0);
  const published = dayList.every((d) => d.published) ? dayList.map((d) => d.published!.distanceM) : null;
  const kinds = [...new Set(dayList.flatMap((d) => (d.sleep ? [d.sleep.kind] : [])))];
  return {
    hike: spec.id, name: spec.name, region: regionId, basis: spec.basis, walked: spec.walked ?? null,
    ...(dayList.some((d) => d.partial) ? { partial: true as const } : {}),
    days: dayList.length, sleeps: dayList.filter((d) => d.sleep).length,
    distanceM: sum('distanceM'), ascentM: sum('ascentM'), descentM: sum('descentM'),
    publishedDistancesM: published, sleepKind: kinds.length === 1 ? kinds[0] : null, closure: spec.closure ?? null,
    dayList, waypoints: placeWaypoints(spec, days),
    text: spec.text ?? null, sources: spec.sources ?? [], permits: spec.permits ?? [], variants: spec.variants ?? null
  };
}

const summaryOf = (h: MultiDayHike): MultiDaySummary => ({
  hike: h.hike, days: h.days, distanceM: h.distanceM, ascentM: h.ascentM, sleeps: h.sleeps, basis: h.basis, walked: h.walked,
  ...(h.partial ? { partial: true as const } : {}),
  publishedDistancesM: h.publishedDistancesM, sleepKind: h.sleepKind, closure: h.closure
});

/**
 * The route list with every region's multi-day hikes in it, the standalone hikes' whole lines added to
 * the route lines, and each region's day lines told the route they belong to.
 */
export function withMultiDay(args: {
  index: RouteIndexEntry[];
  content: RouteContent[];
  lines: TrailLine[];
  shapes: FeatureCollection<Polygon, { areaId: string; parent: string | null }>;
  regions: MultiDayInput[];
}) {
  const index = [...args.index];
  const content = [...args.content];
  const lines = [...args.lines];
  const dayLines = new Map<string, DayCollection>();
  const areaNames = areaNamesOf(args.index);
  for (const { regionId, file, days } of args.regions) {
    const out: DayFeature[] = [];
    for (const spec of file.hikes) {
      const mine = days.features.filter((f) => f.properties.hike === spec.id).sort((a, b) => a.properties.day - b.properties.day);
      const hike = hikeOf(regionId, spec, mine);
      const id = spec.route ?? `${regionId}--${spec.id}`;
      const at = index.findIndex((e) => e.id === id);
      if (spec.route) {
        // The hike is a route already listed: one entry, with the hike's facts added.
        if (at < 0) throw new Error(`multi-day ${spec.id}: no route ${spec.route}`);
        const c = content.findIndex((e) => e.id === id);
        index[at] = { ...index[at], multiDay: summaryOf(hike) } as RouteIndexEntry;
        // Its numbers are the hike's, days summed, not those of the longest stretch of the route's line.
        content[c] = { ...content[c], lineStats: { distanceM: hike.distanceM, ascentM: hike.ascentM }, multiDay: hike } as RouteContent;
        if (!index[at].hasLine) {
          if (hike.partial) throw new Error(`multi-day ${spec.id}: its line has a gap, so it needs a route with its own line (the days joined into one would draw across the gap)`);
          // A guide entry with no line of its own (the Otter): the hike's days are its line.
          const segmentId = `${id}/main/main`;
          const basis = mine.some((d) => d.properties.basis === 'approximate') ? 'approximate' : 'mapped';
          index[at] = { ...index[at], hasLine: true } as RouteIndexEntry;
          content[c] = { ...content[c], hasLine: true, segments: [{ segmentId, role: 'main', name: null, note: null }] } as RouteContent;
          lines.push({ type: 'Feature', properties: { routeId: id, segmentId, role: 'main', basis }, geometry: { type: 'LineString', coordinates: joinDays(mine) } });
        }
      } else {
        if (at >= 0) throw new Error(`multi-day ${spec.id}: the id ${id} is taken`);
        if (hike.partial) throw new Error(`multi-day ${spec.id}: its line has a gap, so it needs a route with its own line (the days joined into one would draw across the gap)`);
        const whole = joinDays(mine);
        const basis = mine.some((d) => d.properties.basis === 'approximate') ? 'approximate' : 'mapped';
        const mid = midpoint([whole]);
        const entry = {
          id, title: spec.name, area: areaPathAt(mid, args.shapes, areaNames, regionId),
          coords: { lat: mid[1], lon: mid[0], zoom: 12 },
          coordsSource: 'line', coordsAccuracyM: null, coordsOsm: null,
          mentionedPaths: [], hasLine: true,
          grade: null, gradeSource: null, graded: false, time: null, heightGain: null, isFullEntry: false,
          source: 'kaapspoor', difficulty: null
        } satisfies RouteIndexEntry;
        index.push({ ...entry, multiDay: summaryOf(hike) } as RouteIndexEntry);
        content.push({
          ...entry, sections: {}, description: '', related: [], attachments: [], photoCount: 0, sourceUrl: '',
          segments: [{ segmentId: `${id}/main/main`, role: 'main', name: null, note: null }],
          lineStats: { distanceM: hike.distanceM, ascentM: hike.ascentM },
          multiDay: hike
        } as RouteContent);
        lines.push({
          type: 'Feature',
          properties: { routeId: id, segmentId: `${id}/main/main`, role: 'main', basis },
          geometry: { type: 'LineString', coordinates: whole }
        });
      }
      out.push(...mine.map((f) => ({ ...f, properties: { ...f.properties, routeId: id } })));
    }
    dayLines.set(regionId, { type: 'FeatureCollection', features: out });
  }
  const folded = new Set<string>();
  for (const { regionId, file } of args.regions) {
    for (const spec of file.hikes) {
      const own = spec.route ?? `${regionId}--${spec.id}`;
      for (const id of spec.folds ?? []) {
        if (id === own || !index.some((e) => e.id === id)) throw new Error(`multi-day ${spec.id}: cannot fold ${id}: it is the hike itself or not a listed route`);
        folded.add(id);
      }
    }
  }
  return {
    index: index.filter((e) => !folded.has(e.id)),
    content: content.filter((e) => !folded.has(e.id)),
    lines: lines.filter((l) => !folded.has(l.properties.routeId)),
    dayLines
  };
}
