import { readExits, validateExits } from './exits';
import { withSharedPaths } from './shares-path';
import { sameTrails } from './same-trail';
import { withStarts } from './starts';
import { areaLinks, buildSeo } from '../src/lib/seo/seo';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeId } from '../src/lib/data/ids';
import { summariseGrade } from '../src/lib/data/grade';
import { mentionedPaths, type OsmPathName } from '../src/lib/data/path-mentions';
import type {
  RouteEntry,
  RouteIndexEntry,
  RouteContent,
  RouteLineStats,
  RouteLocation,
  RouteSegmentMeta
} from '../src/lib/data/types';
import type { Exposure } from '../src/lib/conditions/words';
import { areaIdOf, routesInArea, type AreasFile } from '../src/lib/data/area-map';
import { entriesInRegion, REGIONS } from '../src/lib/map/region';
import type { FeatureCollection, Point, Polygon } from 'geojson';
import type { Point3 } from '../src/lib/map/profile';
import { isRole } from '../src/lib/data/segments';
import { inferShape, ROUTE_SHAPES, type RouteShape } from '../src/lib/hike/shape';
import { wholeWalk } from '../src/lib/data/whole-walk';
import { withTrails, type TrailLine } from './trails';
import { applySplits, type RouteSplits } from './route-splits';
import { cleanBody, cleanSections, cleanTitle } from './cleanup';
import { validateNotices } from './notices';
import type { NoticesFile } from '../src/lib/data/notices';
import { withPublishedTime } from './published-time';
import { withMultiDay, type DayCollection, type MultiDayFile } from './multi-day';
import type { TrailNote } from '../src/lib/map/trail-notes';
import type { PlacesFile } from '../src/lib/map/places';
import type { Landmark } from '../src/lib/map/landmarks';
import type { TrailheadEntry, TrailheadsFile } from '../src/lib/data/trailheads';
import type { RegionOverviews } from '../src/lib/data/overviews';
import { PURPOSES } from '../src/lib/data/purposes';
import { formerIdProblems, goneRouteProblems } from '../src/lib/data/former-ids';
import {
  resolvePlan, assemble, planSegments, planStats, gapM, joins, JUNCTION_TOLERANCE_M, type PlanSegment
} from '../src/lib/data/plan';

interface RawRoute {
  slug: string; title: string; url: string; area: string[];
  coords: { lat: number; lon: number; zoom: number } | null;
  grade: string | null; grade_source: 'label' | 'prose' | null;
  stats: Record<string, string>; sections: Record<string, string>;
  description: string; related: string[]; attachments: string[];
  photos: { deck_ids: string[]; inline_urls: string[] };
  /** Set by a split (route-splits.ts): the title of the page this route's text was cut from and edited. */
  adaptedFrom?: string;
}
export interface RawDataset { routes: RawRoute[]; [k: string]: unknown; }

export function statValue(stats: Record<string, string>, name: string): string | null {
  const hit = Object.entries(stats).find(([k]) => k.toLowerCase() === name.toLowerCase());
  return hit ? hit[1] : null;
}

export interface RouteLineFeature {
  geometry?: { type: 'LineString'; coordinates: number[][] };
  properties: {
    routeId: string;
    segmentId?: string;
    role?: string;
    name?: string;
    note?: string;
  };
}
export interface RouteLines {
  features: RouteLineFeature[];
}

export function transform(
  raw: RawDataset,
  locations: Record<string, RouteLocation> = {},
  pathNames: OsmPathName[] = [],
  lines: RouteLines = { features: [] }
): { index: RouteIndexEntry[]; content: RouteContent[] } {
  // GeoJSON positions are number[] by spec; narrow each one explicitly to
  // Point3 rather than casting, since a coordinate may or may not carry the
  // elevation sampled at Save.
  const toPoint3 = (coord: number[]): Point3 =>
    coord.length >= 3 ? [coord[0], coord[1], coord[2]] : [coord[0], coord[1]];

  // Every drawn segment, grouped by route, geometry included — the plan's stats
  // need the coordinates even though only the metadata is written out.
  const planByRoute = new Map<string, PlanSegment[]>();
  for (const feature of lines.features) {
    const { routeId: rid, segmentId, role, name, note } = feature.properties;
    // A feature with no role predates the segment schema and cannot be placed;
    // scripts/migrate-segments.ts exists to give it one.
    if (!segmentId || !isRole(role)) continue;
    const list = planByRoute.get(rid) ?? [];
    list.push({
      segmentId, role,
      name: name ?? null,
      note: note ?? null,
      coords: (feature.geometry?.coordinates ?? []).map(toPoint3)
    });
    planByRoute.set(rid, list);
  }

  const segmentsByRoute = new Map<string, RouteSegmentMeta[]>();
  const statsByRoute = new Map<string, RouteLineStats>();
  for (const [rid, segments] of planByRoute) {
    segmentsByRoute.set(
      rid,
      segments.map(({ segmentId, role, name, note }) => ({ segmentId, role, name, note }))
    );
    const plan = resolvePlan(segments);
    if (!plan.choice.main) continue;
    const stats = planStats(assemble(plan.chosen));
    statsByRoute.set(rid, {
      distanceM: Math.round(stats.distanceM),
      ascentM: stats.ascentM === null ? null : Math.round(stats.ascentM),
      descentM: stats.descentM === null ? null : Math.round(stats.descentM)
    });
    // A near miss is almost always a segment whose neighbour was redrawn under
    // it. Warned rather than thrown: the build must still produce a site, and
    // the picker already refuses to OFFER an unconnected pairing, so the reader
    // never sees a total that crosses this gap.
    //
    // Judged purely locally against EACH main, not against the resolved plan:
    // `plan.approaches`/`plan.exits` are only the pairings computed for the
    // ONE chosen main (the first in file order), so on a route with a second
    // main an approach that meets IT exactly was never considered for that
    // main at all, and testing plan membership would misreport a perfect
    // junction as a near miss.
    const mains = segments.filter((s) => s.role === 'main');
    for (const main of mains) {
      for (const s of segments) {
        if (s.role === 'approach' && !joins(s, main)) {
          const d = gapM(s, main);
          if (d <= JUNCTION_TOLERANCE_M) {
            console.warn(`${s.segmentId} does not meet ${main.segmentId} (${d.toFixed(1)} m)`);
          }
        }
        if (s.role === 'exit' && !joins(main, s)) {
          const d = gapM(main, s);
          if (d <= JUNCTION_TOLERANCE_M) {
            console.warn(`${s.segmentId} does not meet ${main.segmentId} (${d.toFixed(1)} m)`);
          }
        }
      }
    }
  }
  // The scrape's leftovers (slideshow captions, page suffixes, words run together) go here, by
  // generic rules (scripts/cleanup.ts), so data/routes.json stays as scraped.
  // Paths are still found in the text as scraped: a slideshow's caption is often the one place a
  // page names its own mapped path, and the map labels what a route mentions.
  const scrapedText = new Map(raw.routes.map((r) => [`${r.area.join('/')}/${r.slug}`, Object.values(r.sections).join(' ')]));
  raw = {
    ...raw,
    routes: raw.routes.map((r) => ({
      ...r, title: cleanTitle(r.title), sections: cleanSections(r.sections, r.title), description: cleanBody(r.description, r.title)
    }))
  };
  const idFor = (r: RawRoute) => routeId(r.area, r.slug);
  // The source's `related` field is the full site nav (every page links to
  // every other), so it is useless as relations. Instead relate routes that
  // share the same area path — "other routes in this sub-area".
  const areaKey = (area: string[]) => JSON.stringify(area);
  const siblings = new Map<string, { id: string; title: string }[]>();
  for (const r of raw.routes) {
    const key = areaKey(r.area);
    const list = siblings.get(key) ?? [];
    list.push({ id: idFor(r), title: r.title });
    siblings.set(key, list);
  }

  const index: RouteIndexEntry[] = [];
  const content: RouteContent[] = [];
  for (const r of raw.routes) {
    const id = idFor(r);
    // route-locations.json is the single source of truth for provenance and
    // wins over the crawl's own coords: a curated entry exists precisely
    // because somebody judged the crawl coordinate wrong or missing.
    //
    // The gate that used to drop every `area-approx` entry here was lifted in
    // Phase 4c, on the condition its own comment set: that the map could draw
    // uncertainty first. It can. What now keeps the Otter Trail's area centroid
    // — near Worcester, 450 km from the walk — from passing as a surveyed
    // position is not this function but two things downstream, and removing
    // either one puts the gate back on the table:
    //
    //   1. src/lib/map/pins.ts draws a route with `coordsSource: 'area-approx'`
    //      as a HOLLOW pin, always, at every zoom, selected or not.
    //   2. Selecting one draws its accuracy circle and frames the camera on
    //      that circle rather than flying to z14, so the radius is visible
    //      rather than implied.
    //
    // Both depend on `coordsAccuracyM` and `coordsSource` reaching the app, so
    // they are written out below rather than nulled.
    const recorded = locations[id];
    // An area centroid is strictly less information than a coordinate for the
    // route itself: it is a fallback for a route that has nothing, never a
    // replacement for something better. (geocode only emits it as a last
    // resort, so today this changes no route — it is here so a future re-crawl
    // cannot quietly downgrade a real coordinate to its area's midpoint.)
    const location = recorded?.source === 'area-approx' && r.coords ? undefined : recorded;
    const entry: RouteEntry = {
      id, title: r.title, area: r.area,
      coords: location?.coords ?? r.coords,
      coordsSource: location?.source ?? (r.coords ? 'crawl' : null),
      // Only `area-approx` carries a radius; the discriminated union in
      // types.ts is what makes reading it off any other source impossible.
      coordsAccuracyM: location?.source === 'area-approx' ? location.accuracyM : null,
      // Only a precise location can carry an OSM reference; the discriminated
      // union means `area-approx` never reaches `.osm` at all.
      coordsOsm: location && location.source !== 'area-approx' ? (location.osm ?? null) : null,
      // Matched against the prose, not the title: this is what the description
      // TALKS ABOUT, which is what makes the map readable beside it. Lives on
      // the index rather than the per-route content because the map needs the
      // union of all of them at load time to label the static tier, and
      // `npm test` runs before `build:data` has ever produced anything.
      mentionedPaths: mentionedPaths(scrapedText.get(`${r.area.join('/')}/${r.slug}`) ?? '', pathNames),
      // A flag rather than the geometry: the line itself is fetched once,
      // lazily, from a single static file the first time a selection needs it
      // — so 184 index entries do not each carry a few hundred coordinates.
      hasLine: statsByRoute.has(id),
      grade: r.grade, gradeSource: r.grade_source,
      // Whether reviews rate difficulty against a grade (EASIER..HARDER) or on a plain scale.
      graded: summariseGrade(r.grade).level !== null,
      time: statValue(r.stats, 'Time'),
      heightGain: statValue(r.stats, 'Height gain'),
      isFullEntry: Object.keys(r.stats).length > 0 || r.grade_source === 'label',
      source: 'mountain-meanders',
      difficulty: null
    };
    index.push(entry);
    const related = (siblings.get(areaKey(r.area)) ?? [])
      .filter((s) => s.id !== id)
      .sort((a, b) => a.title.localeCompare(b.title));
    content.push({
      ...entry, sections: r.sections, description: r.description,
      related, attachments: r.attachments,
      photoCount: r.photos.deck_ids.length + r.photos.inline_urls.length,
      sourceUrl: r.url,
      ...(r.adaptedFrom ? { adaptedFrom: r.adaptedFrom } : {}),
      segments: segmentsByRoute.get(id) ?? [],
      lineStats: statsByRoute.get(id) ?? null
    });
  }
  return { index, content };
}

/**
 * Puts data/route-shapes.json's shapes on the routes; a route not listed gets no `shape` at all. A
 * route given as there and back is counted as its line twice wherever its figures are said, so it
 * needs its reason in `because`, and a line that is the way out and nothing else.
 */
export function withShapes(
  index: RouteIndexEntry[], content: RouteContent[], shapes: Record<string, string>, because: Record<string, string> = {},
  lines: Parameters<typeof planSegments>[0]['features'] = []
): void {
  const ids = new Set(index.map((e) => e.id));
  const problems = Object.entries(shapes).flatMap(([id, shape]) => [
    ...(ids.has(id) ? [] : [`no such route: ${id}`]),
    ...(ROUTE_SHAPES.includes(shape as RouteShape) ? [] : [`${id}: no such shape: ${shape}`])
  ]);
  const pages = new Map(content.map((c) => [c.id, c]));
  for (const id of Object.keys(because)) if (shapes[id] !== 'out-and-back') problems.push(`${id}: a reason, but no walk there and back`);
  for (const id of Object.keys(shapes).filter((id) => shapes[id] === 'out-and-back' && pages.has(id))) {
    const { lineStats, multiDay, segments } = pages.get(id)!;
    // The walk the card counts, a guide route's approach and all, as the route page puts it together.
    const line = assemble(resolvePlan(planSegments({ features: lines }, id, segments)).chosen);
    if (!because[id]?.trim()) problems.push(`${id}: there and back, with no reason given`);
    if (!lineStats || multiDay) problems.push(`${id}: there and back, with no line of its own to count twice`);
    if (lineStats?.pieces) problems.push(`${id}: there and back, but its line is in pieces, so twice its length is not the walk's`);
    if (segments.some((s) => s.role === 'exit')) problems.push(`${id}: there and back, but it has a way out of its own`);
    if (line.length && inferShape(line) === 'loop') problems.push(`${id}: there and back, but its line comes back to its start, so it is the whole walk already`);
  }
  if (problems.length) throw new Error(`Route shapes are inconsistent:\n${problems.join('\n')}`);
  for (const e of [...index, ...content]) {
    if (Object.hasOwn(shapes, e.id)) e.shape = shapes[e.id] as RouteShape;
  }
}

/** An entry of data/route-lengths.json: a whole walk's length, whose figure it is and why the line cannot give it. */
export interface LengthRecord { km: number; by: string; url: string; checked: string; why: string }

/** Puts each published length on its route's page: only where the line is in pieces, since a whole line gives its own. */
export function withPublishedLengths(content: RouteContent[], lengths: Record<string, LengthRecord>): void {
  const byId = new Map(content.map((c) => [c.id, c]));
  for (const [id, { km, by, url }] of Object.entries(lengths)) {
    const route = byId.get(id);
    if (!route) throw new Error(`route-lengths.json names a route that does not exist: ${id}`);
    if (!route.lineStats?.pieces || route.multiDay) throw new Error(`route-lengths.json is stale: ${id} has no line in pieces, so its line's own length stands`);
    route.publishedLength = { distanceM: Math.round(km * 1000), by, url };
  }
}

/**
 * Puts each drawn line's measured length on the route's index entry, so a list can say and sort by
 * it without reading every route's own file (Day hikes' lengths). Not on a multi-day hike: its
 * days say theirs. A published length stands for a line that cannot give the walk's, and a walk
 * there and back is its line twice.
 */
export function withDistance(index: RouteIndexEntry[], content: RouteContent[]): void {
  const pages = new Map(content.map((c) => [c.id, c]));
  for (const e of index) {
    const { lineStats: s, publishedLength } = pages.get(e.id) ?? {};
    if (!s || e.multiDay) continue;
    if (publishedLength) {
      e.distanceM = publishedLength.distanceM;
      continue;
    }
    e.distanceM = Math.round(wholeWalk(s, e.shape).distanceM);
    if (s.pieces) e.pieces = s.pieces;
  }
}

/**
 * Puts what each of the app's own routes' lines rests on (its page's `trail.basis`) on its index
 * entry: Day hikes lists such a route only when its whole line is on mapped paths.
 */
export function withBasis(index: RouteIndexEntry[], content: RouteContent[]): void {
  const trails = new Map(content.map((c) => [c.id, c.trail]));
  for (const e of index) {
    const basis = e.source === 'kaapspoor' ? trails.get(e.id)?.basis : undefined;
    if (basis) e.basis = basis;
  }
}

/** An entry of data/route-exposure.json: the route's exposure, and where and when it was checked. */
export type ExposureRecord = Exposure & { sources: { title: string; url: string }[]; checked: string };

/** Writes each listed route's exposure to the south-easter and north-wester onto its page. */
export function withExposure(content: RouteContent[], exposure: Record<string, ExposureRecord>): void {
  const byId = new Map(content.map((c) => [c.id, c]));
  for (const [id, { se, nw, note }] of Object.entries(exposure)) {
    const route = byId.get(id);
    if (!route) throw new Error(`route-exposure.json names a route that does not exist: ${id}`);
    route.exposure = { ...(se ? { se } : {}), ...(nw ? { nw } : {}), ...(note ? { note } : {}) };
  }
}

/** A region's data/route-summaries-<region>.json (scripts/route-summaries.ts). */
export interface SummariesFile { region: string; basis: string; summaries: Record<string, string> }

/** Puts each worked-out summary, with its basis, on its route's page. */
export function withMapSummaries(content: RouteContent[], files: SummariesFile[]): void {
  const byId = new Map(content.map((c) => [c.id, c]));
  for (const { region, basis, summaries } of files) {
    for (const [id, text] of Object.entries(summaries)) {
      const route = byId.get(id);
      if (!route) throw new Error(`route-summaries-${region}.json names a route that does not exist: ${id}`);
      if (!route.hasLine || route.multiDay) {
        throw new Error(`route-summaries-${region}.json is stale: ${id} has no line or is a multi-day hike (npm run summaries)`);
      }
      route.mapSummary = { text, basis };
    }
  }
}

/**
 * Puts each written summary on its route (data/route-summaries.json). A summary for a route that
 * does not exist is an error: the id was mistyped, or the route has gone.
 */
export function withSummaries(routes: { id: string; summary?: string }[], summaries: Record<string, string>): void {
  const byId = new Map(routes.map((r) => [r.id, r]));
  for (const [id, text] of Object.entries(summaries)) {
    const route = byId.get(id);
    if (!route) throw new Error(`route-summaries.json names a route that does not exist: ${id}`);
    if (text.trim()) route.summary = text.trim();
  }
}

/** A region's route network from data/, or an empty collection when it has none. */
export function readNetwork(dataDir: string, regionId: string): { type: 'FeatureCollection'; features: unknown[] } {
  return readRegionData(dataDir, 'network', regionId);
}

/** A region's `<kind>-<region>.geojson` from data/, or an empty collection when it has none. */
export function readRegionData(
  dataDir: string,
  kind: 'network' | 'trip',
  regionId: string
): { type: 'FeatureCollection'; features: unknown[] } {
  const path = resolve(dataDir, `${kind}-${regionId}.geojson`);
  return existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf-8'))
    : { type: 'FeatureCollection', features: [] };
}

/** A region's multi-day hikes and their built day lines from data/, or none when it has no file. */
export function readMultiDay(dataDir: string, regionId: string): { file: MultiDayFile; days: DayCollection } {
  const spec = resolve(dataDir, `multi-day-${regionId}.json`);
  const built = resolve(dataDir, `multi-day-${regionId}.geojson`);
  if (!existsSync(spec)) return { file: { region: regionId, hikes: [] }, days: { type: 'FeatureCollection', features: [] } };
  if (!existsSync(built)) throw new Error(`${built} is missing: run tools/multi-day/build.py ${regionId}`);
  return { file: JSON.parse(readFileSync(spec, 'utf-8')), days: JSON.parse(readFileSync(built, 'utf-8')) };
}

/** A region's purpose overviews from data/, or none when it has no file. */
export function readOverviews(dataDir: string, regionId: string): { overviews: RegionOverviews } {
  const path = resolve(dataDir, `overviews-${regionId}.json`);
  return existsSync(path) ? { overviews: JSON.parse(readFileSync(path, 'utf-8')).overviews ?? {} } : { overviews: {} };
}

/** An overview that names a route or place the app does not have, or no source; empty when good. */
export function validateOverviews(regionId: string, overviews: RegionOverviews, routeIds: Set<string>, placeNames: Set<string>): string[] {
  const problems: string[] = [];
  for (const [id, o] of Object.entries(overviews)) {
    const at = `overviews-${regionId} ${id}`;
    if (!PURPOSES.some((p) => p.id === id)) problems.push(`${at}: no such purpose`);
    if (!o.sources.length) problems.push(`${at}: no sources`);
    if (o.picks.length > 3) problems.push(`${at}: more than three picks`);
    for (const p of o.picks) {
      if (p.route !== undefined ? !routeIds.has(p.route) : !placeNames.has(p.place)) problems.push(`${at}: no ${p.route ?? p.place}`);
    }
  }
  return problems;
}

/** A region's sourced trail notes from data/, or none when it has no file. */
export function readTrailNotes(dataDir: string, regionId: string): { trails: unknown[] } {
  const path = resolve(dataDir, `trail-notes-${regionId}.json`);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : { trails: [] };
}

/** The names on a region's map (scripts/map-names.ts); none for a region not yet read. */
export function readMapNames(dataDir: string, regionId: string): { names: unknown[] } {
  const path = resolve(dataDir, `map-names-${regionId}.json`);
  return existsSync(path) ? { names: JSON.parse(readFileSync(path, 'utf-8')).names ?? [] } : { names: [] };
}

/** A region's landmark descriptions from data/, or none. */
export function readLandmarks(dataDir: string, regionId: string): { landmarks: unknown[] } {
  const path = resolve(dataDir, `landmarks-${regionId}.json`);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : { landmarks: [] };
}

/** Cross-checks data/areas.json against the shapes and the route index; returns problems, empty when good. */
export function validateAreas(
  index: RouteIndexEntry[],
  file: AreasFile,
  shapes: FeatureCollection<Polygon, { areaId: string; parent: string | null }>
): string[] {
  const problems: string[] = [];
  const defined = new Set(file.areas.map((a) => a.id));
  const shaped = new Set(shapes.features.map((f) => f.properties.areaId));
  const routeIds = new Set(index.map((e) => e.id));
  // A one-segment id other than table-mountain is a lone route filed above any
  // area (Cape Point sits directly under 'peninsula'); it has no area to show.
  // A one-segment id other than table-mountain is a lone route filed above any
  // area (Cape Point sits directly under 'peninsula'); it has no area to show.
  // A region with a single guide area and no definition for it lists its routes flat (the Cederberg).
  for (const region of REGIONS) {
    const ids = [...new Set(entriesInRegion(index, region).map(areaIdOf))].filter((id) => id.includes('--') || id === 'table-mountain');
    if (ids.length === 1 && ids[0] !== 'table-mountain' && !defined.has(ids[0])) continue;
    for (const id of ids) if (!defined.has(id)) problems.push(`in-region area ${id} has no entry in areas.json`);
  }
  for (const a of file.areas) {
    if (!shaped.has(a.id)) problems.push(`area ${a.id} has no shape in areas.geojson`);
    const members = new Set(routesInArea(index, a.id).map((e) => e.id));
    for (const p of a.popular) {
      if (!routeIds.has(p.routeId)) problems.push(`area ${a.id}: popular route ${p.routeId} does not exist`);
      else if (!members.has(p.routeId)) problems.push(`area ${a.id}: popular route ${p.routeId} is not in area ${a.id}`);
      if (p.sources.length === 0) problems.push(`area ${a.id}: popular route ${p.routeId} has no sources`);
    }
  }
  for (const id of shaped) {
    if (!defined.has(id)) problems.push(`shape ${id} has an unknown areaId (not in areas.json)`);
  }
  return problems;
}

/** The kinds of place the map has a colour for (tools/tiles/classify_parks.py). */
const PLACE_KINDS = ['national_park', 'reserve', 'garden', 'park', 'forest'];

type PlaceShapes = FeatureCollection<Polygon, { id: string; name: string; kind: string; ha: number; lz: number }>;

/** Our own place outlines (data/places.geojson): what is wrong with them, empty when good. */
export function validatePlaceShapes(shapes: PlaceShapes): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  shapes.features.forEach(({ geometry, properties: p }, i) => {
    const at = `places ${p.id || `feature ${i}`}`;
    if (!p.id) problems.push(`${at}: no id`);
    else if (seen.has(p.id)) problems.push(`${at}: id used twice`);
    seen.add(p.id);
    if (!p.name) problems.push(`${at}: no name`);
    if (!PLACE_KINDS.includes(p.kind)) problems.push(`${at}: kind ${p.kind} is not one of ${PLACE_KINDS.join(', ')}`);
    // Without lz the label's zoom filter never passes, so the place would go unnamed.
    if (typeof p.lz !== 'number') problems.push(`${at}: no lz`);
    if (typeof p.ha !== 'number') problems.push(`${at}: no ha`);
    if (geometry.type !== 'Polygon') problems.push(`${at}: not a polygon`);
  });
  return problems;
}

/** A region's place write-ups (data/places-<region>.json), none when it has no file. */
export function readPlaces(dataDir: string, regionId: string): PlacesFile {
  const path = resolve(dataDir, `places-${regionId}.json`);
  return existsSync(path)
    ? { region: regionId, places: JSON.parse(readFileSync(path, 'utf-8')).places ?? [] }
    : { region: regionId, places: [] };
}

/**
 * The region's write-ups with where each of our own outlines is: its name's point, label zoom and
 * bounds, from the outline, so they are never typed into the write-up. OSM places are left as written.
 */
export function locatePlaces(file: PlacesFile, shapes: PlaceShapes): PlacesFile {
  const labels = new Map(placeLabels(shapes).features.map((f) => [f.properties.id, f]));
  const outlines = new Map(shapes.features.map((f) => [f.properties.id, f.geometry.coordinates[0]]));
  return {
    ...file,
    places: file.places.map((e) => {
      const label = e.id === undefined ? undefined : labels.get(e.id);
      if (!label) return e;
      const ring = outlines.get(e.id!)!;
      const xs = ring.map((c) => c[0]);
      const ys = ring.map((c) => c[1]);
      return {
        ...e,
        centre: label.geometry.coordinates as [number, number],
        lz: label.properties.lz,
        bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
      };
    })
  };
}

/** Sources a write-up may not be taken from (the write-up source rules). */
const BARRED_SOURCES = /(^|\.)(darklife\.co\.za|alltrails\.com)$/;

/**
 * A region's place write-ups: what is wrong with them, empty when good. `outlineIds` are the ids in
 * data/places.geojson, `routeIds` the route index's.
 */
export function validatePlaces(regionId: string, file: PlacesFile, outlineIds: Set<string>, routeIds: Set<string>): string[] {
  const problems: string[] = [];
  const joins = new Set<string>();
  file.places.forEach((e, i) => {
    const at = `places-${regionId} ${e.name || `entry ${i}`}`;
    if (!e.name) problems.push(`${at}: no name`);
    if (!PLACE_KINDS.includes(e.kind)) problems.push(`${at}: kind ${e.kind} is not one of ${PLACE_KINDS.join(', ')}`);
    if (!e.about) problems.push(`${at}: no about`);
    if (!e.sources?.length) problems.push(`${at}: no sources`);
    for (const s of e.sources ?? []) {
      let host = '';
      try { host = new URL(s.url).hostname; } catch { problems.push(`${at}: source ${s.url} is not a URL`); }
      if (BARRED_SOURCES.test(host)) problems.push(`${at}: source ${host} is not allowed`);
    }
    if (typeof e.checked !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.checked)) problems.push(`${at}: no checked date (YYYY-MM-DD)`);
    if ((e.id === undefined) === (e.osmId === undefined)) problems.push(`${at}: exactly one of id or osmId`);
    if (e.id !== undefined && !outlineIds.has(e.id)) problems.push(`${at}: no outline ${e.id} in places.geojson`);
    // Each outline opens one card: its own id, its OSM id, or an OSM id another entry lists as an alias.
    for (const alias of e.alsoOsmIds ?? []) if (!/^[nwr]\d+$/.test(alias)) problems.push(`${at}: alias ${alias} is not an OSM id`);
    const ownJoin = e.id !== undefined ? `id ${e.id}` : `osm ${e.osmId}`;
    for (const join of [ownJoin, ...(e.alsoOsmIds ?? []).map((a) => `osm ${a}`)]) {
      if (joins.has(join)) problems.push(`${at}: ${join} has two entries`);
      joins.add(join);
    }
    // The search and Explore fly there: an OSM place's entry says where (locatePlaces does ours).
    if (!e.centre) problems.push(`${at}: no centre`);
    // Two finite numbers, longitude first: South Africa's lon and lat ranges do not overlap, so
    // a centre written [lat, lon] lands outside them.
    else if (
      !Array.isArray(e.centre) || e.centre.length !== 2 || !e.centre.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
      e.centre[0] < 16 || e.centre[0] > 33 || e.centre[1] < -35 || e.centre[1] > -22
    ) problems.push(`${at}: centre ${e.centre} is not [lon, lat] in South Africa`);
    if (typeof e.lz !== 'number') problems.push(`${at}: no lz`);
    for (const r of e.routes ?? []) if (!routeIds.has(r)) problems.push(`${at}: no route ${r}`);
    for (const g of e.gates ?? []) {
      const gate = `${at}: gate ${g.name || '(no name)'}`;
      if (!g.name) problems.push(`${gate}: no name`);
      if (!g.note) problems.push(`${gate}: no note`);
      if (!/^n\d+$/.test(String(g.osm))) problems.push(`${gate}: osm ${g.osm} is not an OSM node`);
      if (!(Number.isFinite(g.lon) && Number.isFinite(g.lat) && g.lon >= 16 && g.lon <= 33 && g.lat >= -35 && g.lat <= -22)) {
        problems.push(`${gate}: not a point in South Africa`);
      }
      const titles = new Set((e.sources ?? []).map((x) => x.title));
      for (const t of g.sources ?? []) if (!titles.has(t)) problems.push(`${gate}: source ${t} is not one of the place's`);
    }
  });
  return problems;
}

/** A region's trailheads from data/, none when it has no file. */
export function readTrailheads(dataDir: string, regionId: string): TrailheadsFile {
  const path = resolve(dataDir, `trailheads-${regionId}.json`);
  return existsSync(path)
    ? { region: regionId, trailheads: JSON.parse(readFileSync(path, 'utf-8')).trailheads ?? [] }
    : { region: regionId, trailheads: [] };
}

/**
 * What is wrong with a region's trailheads, empty when good. `routeIds` are the route index's,
 * `placeIds` the ids and OSM ids of the region's place write-ups.
 */
export function validateTrailheads(regionId: string, file: TrailheadsFile, routeIds: Set<string>, placeIds: Set<string>): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const day = /^\d{4}-\d{2}-\d{2}$/;
  for (const t of file.trailheads) {
    const at = `trailheads-${regionId} ${t.id || t.name}`;
    if (!t.id || !t.name) problems.push(`${at}: no id or name`);
    if (ids.has(t.id)) problems.push(`${at}: ${t.id} has two entries`);
    ids.add(t.id);
    if (!(t.lon >= 16 && t.lon <= 33 && t.lat >= -35 && t.lat <= -22)) problems.push(`${at}: not a point in South Africa`);
    if (!t.sources?.length) problems.push(`${at}: no sources`);
    for (const s of t.sources ?? []) {
      let host = '';
      try { host = new URL(s.url).hostname; } catch { problems.push(`${at}: source ${s.url} is not a URL`); }
      if (BARRED_SOURCES.test(host)) problems.push(`${at}: source ${host} is not allowed`);
    }
    if (!day.test(String(t.checked))) problems.push(`${at}: no checked date (YYYY-MM-DD)`);
    for (const w of t.safety ?? []) {
      if (!w.text || !w.by) problems.push(`${at}: a warning needs its words and who gave it`);
      if (w.date !== '' && !day.test(w.date)) problems.push(`${at}: warning date ${w.date} is not YYYY-MM-DD`);
    }
    if (t.placeId !== undefined && !placeIds.has(t.placeId)) problems.push(`${at}: no place ${t.placeId}`);
    for (const r of t.routes ?? []) if (!routeIds.has(r)) problems.push(`${at}: no route ${r}`);
  }
  return problems;
}

/** Writes onto each route's page the ids of the trailheads it starts from. */
export function withTrailheads(content: RouteContent[], trailheads: TrailheadEntry[]): void {
  for (const c of content) c.trailheads = trailheads.filter((t) => t.routes.includes(c.id)).map((t) => t.id);
}

/**
 * Each place's gates as landmarks, so the map draws them (the 'landmark-gates' layer) and a tap
 * opens a card: the gate's note and the place it lets into, on the OSM node's point.
 */
export function gateLandmarks(file: PlacesFile): Landmark[] {
  return file.places.flatMap((e) =>
    (e.gates ?? []).map((g) => {
      const url = `https://www.openstreetmap.org/node/${g.osm.slice(1)}`;
      return {
        name: g.name, kind: 'park-gate', lon: g.lon, lat: g.lat,
        ...(g.osmName ? { osmName: g.osmName } : {}),
        text: `${g.note} A gate into ${e.name}.`,
        sources: [{ title: `OpenStreetMap node ${g.osm.slice(1)}`, url }, ...e.sources.filter((x) => !g.sources || g.sources.includes(x.title))],
        position: url,
        checked: e.checked
      };
    })
  );
}

/** One tickable landmark, as the site publishes it for the server and for "Places you've been". */
export interface LandmarkIndexRow { id: string; region: string; name: string; kind: string; lon: number; lat: number }

/**
 * Every landmark a hiker can tick ("Been here"), in id order: those with a permanent id whose kind
 * is not 'trailhead'. The gates the build makes from the places have no id, so they are left out.
 * The server fills its landmark table from this list (static/data/landmark-index.json).
 */
export function landmarkIndex(files: { region: string; landmarks: unknown[] }[]): LandmarkIndexRow[] {
  return files
    .flatMap((f) => (f.landmarks as Landmark[]).filter((l) => l.id && l.kind !== 'trailhead')
      .map((l) => ({ id: l.id!, region: f.region, name: l.name, kind: l.kind, lon: l.lon, lat: l.lat })))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * A point inside the outline for its name: the middle of the widest stretch of it along the line of
 * latitude through its middle, as classify_parks.py places the OSM places' names. A centroid can fall
 * outside a concave outline.
 */
function insidePoint(rings: number[][][]): [number, number] {
  const lats = rings[0].map((c) => c[1]);
  const y = (Math.min(...lats) + Math.max(...lats)) / 2;
  const crossings: number[] = [];
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1];
      const [bx, by] = ring[i];
      if (ay > y !== by > y) crossings.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    }
  }
  crossings.sort((a, b) => a - b);
  let best: [number, number] = [crossings[0], crossings[1]];
  for (let i = 2; i + 1 < crossings.length; i += 2) {
    if (crossings[i + 1] - crossings[i] > best[1] - best[0]) best = [crossings[i], crossings[i + 1]];
  }
  return [(best[0] + best[1]) / 2, y];
}

/** One label point per outline, carrying its properties. */
export function placeLabels(shapes: PlaceShapes): FeatureCollection<Point, PlaceShapes['features'][number]['properties']> {
  return {
    type: 'FeatureCollection',
    features: shapes.features.map((f) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: insidePoint(f.geometry.coordinates) },
      properties: f.properties
    }))
  };
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const scraped = JSON.parse(readFileSync(resolve(here, '../../data/routes.json'), 'utf-8')) as RawDataset;
  // Pages that describe two routes become two records first (scripts/route-splits.ts).
  const splitsPath = resolve(here, '../../data/route-splits.json');
  const raw = existsSync(splitsPath)
    ? applySplits(scraped, JSON.parse(readFileSync(splitsPath, 'utf-8')) as RouteSplits)
    : scraped;
  // Absent on a fresh clone that has not run tools/geocode yet; every route
  // then falls back to its crawl coordinate, which is the pre-Phase-3 behaviour.
  const locationsPath = resolve(here, '../../data/route-locations.json');
  const locations = existsSync(locationsPath)
    ? (JSON.parse(readFileSync(locationsPath, 'utf-8')).locations as Record<string, RouteLocation>)
    : {};
  // Absent on a clone that has not run tools/pathnames; every route then names
  // no paths, which is the pre-Phase-4e behaviour and builds fine.
  const pathNamesPath = resolve(here, '../../data/osm-path-names.json');
  const pathNames = existsSync(pathNamesPath)
    ? (JSON.parse(readFileSync(pathNamesPath, 'utf-8')).names as OsmPathName[])
    : [];
  // Absent on a clone that has not run tools/routelines; every route then has
  // no line, which is the pre-Phase-4d behaviour and builds fine.
  const linesPath = resolve(here, '../../data/route-lines.geojson');
  const lines = existsSync(linesPath)
    ? (JSON.parse(readFileSync(linesPath, 'utf-8')) as RouteLines)
    : { features: [] };
  const dataDir = resolve(here, '../../data');
  const regions = JSON.parse(readFileSync(resolve(here, '../../tools/tiles/regions.json'), 'utf-8')).regions as
    { id: string; bbox: { west: number; south: number; east: number; north: number } }[];
  const regionIds = regions.map((r) => r.id);
  const regionBoxes = new Map(regions.map((r) => [r.id, r.bbox]));
  const guide = transform(raw, locations, pathNames, lines);
  const areasFile = JSON.parse(readFileSync(resolve(here, '../../data/areas.json'), 'utf-8')) as AreasFile;
  const areaShapes = JSON.parse(readFileSync(resolve(here, '../../data/areas.geojson'), 'utf-8')) as
    FeatureCollection<Polygon, { areaId: string; parent: string | null }>;
  // Every region's network routes join the list (scripts/trails.ts).
  const sameAsPath = resolve(dataDir, 'route-same-as.json');
  const trails = withTrails({
    guide, lines, shapes: areaShapes, regionIds,
    readNetwork: (id) => readNetwork(dataDir, id) as never,
    notes: Object.fromEntries(regionIds.map((id) => [id, readTrailNotes(dataDir, id).trails as TrailNote[]])),
    sameAs: existsSync(sameAsPath) ? JSON.parse(readFileSync(sameAsPath, 'utf-8')).sameAs : {},
    samePath: existsSync(sameAsPath) ? JSON.parse(readFileSync(sameAsPath, 'utf-8')).samePath ?? {} : {},
    gaps: JSON.parse(readFileSync(resolve(dataDir, 'route-line-gaps.json'), 'utf-8')).gaps,
    titles: JSON.parse(readFileSync(resolve(dataDir, 'route-titles.json'), 'utf-8')).titles,
    direction: JSON.parse(readFileSync(resolve(dataDir, 'route-direction.json'), 'utf-8'))
  });
  const { networks } = trails;
  // Every region's multi-day hikes join the list too (scripts/multi-day.ts).
  const multiDay = withMultiDay({
    index: trails.index, content: trails.content, lines: trails.allLines.features as TrailLine[], shapes: areaShapes,
    regions: regionIds.map((id) => ({ regionId: id, ...readMultiDay(dataDir, id) }))
  });
  const { index, content } = multiDay;
  const { shapes, because } = JSON.parse(readFileSync(resolve(dataDir, 'route-shapes.json'), 'utf-8'));
  withShapes(index, content, shapes, because, multiDay.lines as Parameters<typeof withShapes>[4]);
  withPublishedLengths(content, JSON.parse(readFileSync(resolve(dataDir, 'route-lengths.json'), 'utf-8')).lengths);
  withDistance(index, content);
  withBasis(index, content);
  // Which routes any source gives a time for: only the others show an estimate.
  withPublishedTime(content, regionIds.flatMap((id) => readTrailNotes(dataDir, id).trails as TrailNote[]));
  const allLines = { ...trails.allLines, features: multiDay.lines };
  // The notices the site publishes and the app reads at start (app/static/notices.json): checked
  // here so a notice the app would drop, or one on a route that no longer exists, fails the build.
  const noticesFile = JSON.parse(readFileSync(resolve(here, '../static/notices.json'), 'utf-8')) as NoticesFile;
  const noticeProblems = validateNotices(noticesFile, new Set(index.map((e) => e.id)));
  if (noticeProblems.length) throw new Error(`Notices are inconsistent:\n${noticeProblems.join('\n')}`);
  const areaProblems = validateAreas(index, areasFile, areaShapes);
  if (areaProblems.length) throw new Error(`Area data is inconsistent:\n${areaProblems.join('\n')}`);
  const places = JSON.parse(readFileSync(resolve(dataDir, 'places.geojson'), 'utf-8')) as PlaceShapes;
  const placeProblems = validatePlaceShapes(places);
  if (placeProblems.length) throw new Error(`Place outlines are inconsistent:\n${placeProblems.join('\n')}`);
  const formerProblems = formerIdProblems(new Set(index.map((e) => e.id)));
  if (formerProblems.length) throw new Error(`Former route ids are inconsistent:\n${formerProblems.join('\n')}`);
  const trailheadFiles = regionIds.map((id) => readTrailheads(dataDir, id));
  const trailheads = trailheadFiles.flatMap((f) => f.trailheads);
  withTrailheads(content, trailheads);
  const mapSummaries = regionIds
    .map((id) => resolve(dataDir, `route-summaries-${id}.json`))
    .filter((path) => existsSync(path))
    .map((path) => JSON.parse(readFileSync(path, 'utf-8')) as SummariesFile);
  withStarts(
    content, JSON.parse(readFileSync(resolve(dataDir, 'route-starts.json'), 'utf-8')).starts,
    new Map(trailheads.map((t) => [t.id, t.name])), new Map(mapSummaries.flatMap((f) => Object.entries(f.summaries)))
  );
  // What search engines read: each route's title, description and readable address, and the area
  // pages that link to every route. Before the index is written: a list row links by the slug.
  const seo = buildSeo(content, areasFile.areas, REGIONS);
  for (const e of [...index, ...content]) {
    const slug = seo.slugs.get(e.id);
    if (slug) e.slug = slug;
  }
  const goneProblems = goneRouteProblems(trails.dropped, new Set(index.flatMap((e) => [e.id, e.slug ?? e.id])), new Set(seo.areas.map((a) => a.id)));
  if (goneProblems.length) throw new Error(`Routes taken off the list are inconsistent:\n${goneProblems.join('\n')}`);
  const parts = sameTrails(content, multiDay.lines);
  for (const e of [...index, ...content]) {
    const whole = parts.get(e.id);
    if (whole) e.sameTrailAs = seo.slugs.get(whole) ?? whole;
  }
  const out = resolve(here, '../static/data');
  // Emptied first, so a route that left the list leaves no file behind: a local build serves what CI does.
  await rm(resolve(out, 'routes'), { recursive: true, force: true });
  await mkdir(resolve(out, 'routes'), { recursive: true });
  await writeFile(resolve(out, 'routes-index.json'), JSON.stringify(index));
  // Copied rather than imported by the app: it is one static asset the map
  // fetches at runtime, and copying keeps data/ the single source of truth.
  await writeFile(resolve(out, 'route-lines.geojson'), JSON.stringify(allLines));
  await writeFile(resolve(out, 'areas.json'), JSON.stringify(areasFile));
  await writeFile(resolve(out, 'areas.geojson'), JSON.stringify(areaShapes));
  await writeFile(resolve(out, 'places.geojson'), JSON.stringify(places));
  await writeFile(resolve(out, 'places-labels.geojson'), JSON.stringify(placeLabels(places)));
  const sharesPath = resolve(dataDir, 'route-shares-path.json');
  if (existsSync(sharesPath)) withSharedPaths(content, JSON.parse(readFileSync(sharesPath, 'utf-8')).pairs);
  const exposurePath = resolve(dataDir, 'route-exposure.json');
  if (existsSync(exposurePath)) withExposure(content, JSON.parse(readFileSync(exposurePath, 'utf-8')).exposure);
  const routeIds = new Set(index.map((e) => e.id));
  withMapSummaries(content, mapSummaries);
  const summariesPath = resolve(dataDir, 'route-summaries.json');
  if (existsSync(summariesPath)) withSummaries(content, JSON.parse(readFileSync(summariesPath, 'utf-8')).summaries);
  for (const c of content) {
    c.seo = seo.routes.get(c.id);
    // A link to another route goes straight to its readable address, not by way of the id's.
    for (const other of [...c.related, ...(c.sharesPath ?? [])]) {
      const slug = seo.slugs.get(other.id);
      if (slug) other.slug = slug;
    }
  }
  const links = areaLinks(seo.areas);
  await mkdir(resolve(out, 'area-pages'), { recursive: true });
  await writeFile(resolve(out, 'area-pages.json'), JSON.stringify(links));
  for (const page of seo.areas) await writeFile(resolve(out, `area-pages/${page.id}.json`), JSON.stringify({ page, all: links }));
  for (const c of content) {
    await writeFile(resolve(out, `routes/${c.id}.json`), JSON.stringify(c));
    // The route page loads its route by what is in the address, so the file answers to the slug too.
    if (c.slug) await writeFile(resolve(out, `routes/${c.slug}.json`), JSON.stringify(c));
  }
  // Every region gets a network file, empty or not, so the map's source never 404s.
  const outlines = places;
  const outlineIds = new Set(outlines.features.map((f) => f.properties.id));
  for (const id of regionIds) {
    const { overviews } = readOverviews(dataDir, id);
    const places = new Set((readLandmarks(dataDir, id).landmarks as { name: string }[]).map((l) => l.name));
    const wrong = validateOverviews(id, overviews, routeIds, places);
    if (wrong.length) throw new Error(`Overviews are inconsistent:\n${wrong.join('\n')}`);
    await writeFile(resolve(out, `overviews-${id}.json`), JSON.stringify({ overviews }));
    const placesFile = locatePlaces(readPlaces(dataDir, id), outlines);
    const wrongPlaces = validatePlaces(id, placesFile, outlineIds, routeIds);
    if (wrongPlaces.length) throw new Error(`Place write-ups are inconsistent:\n${wrongPlaces.join('\n')}`);
    await writeFile(resolve(out, `places-${id}.json`), JSON.stringify(placesFile));
    const trailheads = trailheadFiles.find((f) => f.region === id)!;
    const placeIds = new Set(placesFile.places.flatMap((e) => [e.id, e.osmId].filter((x): x is string => !!x)));
    const wrongTrailheads = validateTrailheads(id, trailheads, routeIds, placeIds);
    if (wrongTrailheads.length) throw new Error(`Trailheads are inconsistent:\n${wrongTrailheads.join('\n')}`);
    await writeFile(resolve(out, `trailheads-${id}.json`), JSON.stringify(trailheads));
    const landmarks = readLandmarks(resolve(here, '../../data'), id);
    await writeFile(resolve(out, `landmarks-${id}.json`), JSON.stringify({ ...landmarks, landmarks: [...landmarks.landmarks, ...gateLandmarks(placesFile)] }));
    await writeFile(resolve(out, `map-names-${id}.json`), JSON.stringify(readMapNames(resolve(here, '../../data'), id)));
    await writeFile(resolve(out, `trail-notes-${id}.json`), JSON.stringify(readTrailNotes(resolve(here, '../../data'), id)));
    const exits = readExits(dataDir, id);
    const wrongExits = validateExits(id, exits, regionBoxes.get(id)!, landmarks.landmarks as { id: string; lon: number; lat: number }[]);
    if (wrongExits.length) throw new Error(`Ways out and shelters are inconsistent:\n${wrongExits.join('\n')}`);
    await writeFile(resolve(out, `exits-${id}.json`), JSON.stringify(exits));
    await writeFile(resolve(out, `network-${id}.geojson`), JSON.stringify(networks.get(id)));
    await writeFile(resolve(out, `trip-${id}.geojson`), JSON.stringify(readRegionData(dataDir, 'trip', id)));
    await writeFile(resolve(out, `multi-day-${id}.geojson`), JSON.stringify(multiDay.dayLines.get(id)));
  }
  // The landmarks a hiker can tick, for the server (it loads this file at start, as it does the routes) and the Been page.
  const tickable = landmarkIndex(regionIds.map((id) => ({ region: id, landmarks: readLandmarks(dataDir, id).landmarks })));
  await writeFile(resolve(out, 'landmark-index.json'), JSON.stringify(tickable));
  const bySource = new Map<string, number>();
  for (const e of index) if (e.coordsSource) bySource.set(e.coordsSource, (bySource.get(e.coordsSource) ?? 0) + 1);
  const withPaths = index.filter((e) => e.mentionedPaths.length).length;
  const vocabulary = new Set(index.flatMap((e) => e.mentionedPaths));
  console.log(
    `transform: ${index.length} routes, ${index.filter((e) => e.coords).length} located ` +
      `(${[...bySource].map(([k, v]) => `${k}=${v}`).join(', ')}); ` +
      `${withPaths} name a mapped path, ${vocabulary.size} distinct names used ` +
      `of ${pathNames.length} available; ` +
      `${index.filter((e) => e.hasLine).length} have a drawn line, ` +
      `${index.filter((e) => 'multiDay' in e).length} are multi-day hikes`
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
