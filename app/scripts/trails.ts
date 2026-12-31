/**
 * Network routes as ordinary route entries: every named OSM route and every
 * hand-built route of every region joins the guide's list, so a route is one
 * kind of thing whatever its source. A network route that is a guide route
 * (same title, or confirmed in data/route-same-as.json) stays the guide's
 * entry and gains the network's facts instead.
 * See docs/superpowers/specs/2026-12-14-one-route-list-design.md.
 */
import { inRing, ringArea } from '../src/lib/map/area-at';
import type { FeatureCollection, Polygon } from 'geojson';
import type { LinePieces, RouteContent, RouteEntry, RouteIndexEntry, RouteLineStats, TrailExtra } from '../src/lib/data/types';
import { areaIdOf, areaPathOf } from '../src/lib/data/area-map';
import { REGIONS } from '../src/lib/map/region';
import { linksOf, sameRouteName, SAC } from '../src/lib/map/network';
import { isPoint3, totalAscentM, totalDescentM, totalDistanceM, type Point3 } from '../src/lib/map/profile';
import { noteFor, type TrailNote } from '../src/lib/map/trail-notes';
import { gapM, JOIN_M, lengthM, wayThrough } from './way-through';

type NetFeature = {
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: number[][] };
};
export interface NetworkInput {
  regionId: string;
  features: NetFeature[];
}
export interface TrailLine {
  type: 'Feature';
  properties: { routeId: string; segmentId?: string; role?: string; basis?: Basis };
  geometry: { type: 'LineString'; coordinates: number[][] };
}

export interface TrailsResult {
  entries: RouteIndexEntry[];
  content: RouteContent[];
  lines: TrailLine[];
  /** Guide id → what the network adds to it. */
  merged: Map<string, TrailExtra>;
  /** Guide id → the network's name for the same route, where it differs from the guide's title: search finds the route by either. */
  aliases: Map<string, string[]>;
  /** Guide id → the OSM line's numbers, for a merged guide route that has no drawn line. */
  mergedStats: Map<string, RouteLineStats>;
  /** Per region: a network feature's `route` → the route id it opens. */
  routeOf: Map<string, Map<string, string>>;
}

/** An area's id → the guide's own spelling of it, so a route files exactly where its guide routes do. */
export function areaNamesOf(guides: RouteIndexEntry[]): Map<string, string[]> {
  const areaNames = new Map<string, string[]>();
  for (const g of guides) {
    const id = areaIdOf(g);
    if (!areaNames.has(id)) areaNames.set(id, areaPathOf(g));
  }
  return areaNames;
}

/** The area path of the smallest area shape holding `point`, or just the region when none does. */
export function areaPathAt(
  point: number[],
  shapes: FeatureCollection<Polygon, { areaId: string; parent: string | null }>,
  areaNames: Map<string, string[]>,
  regionId: string
): string[] {
  const holding = shapes.features
    .filter((s) => inRing(point, s.geometry.coordinates[0]))
    .sort((a, b) => ringArea(a.geometry.coordinates[0]) - ringArea(b.geometry.coordinates[0]));
  const areaId = holding[0]?.properties.areaId;
  return (areaId && areaNames.get(areaId)) || [regionId];
}

/** The coordinate halfway along the pieces, walked in order. */
export function midpoint(pieces: number[][][]): number[] {
  const all = pieces.flat();
  const total = pieces.reduce((a, p) => a + totalDistanceM(p.map((c) => [c[0], c[1]] as Point3)), 0);
  let walked = 0;
  for (const p of pieces) {
    for (let i = 1; i < p.length; i++) {
      walked += totalDistanceM([[p[i - 1][0], p[i - 1][1]], [p[i][0], p[i][1]]]);
      if (walked >= total / 2) return p[i];
    }
  }
  return all[0];
}

/**
 * A name on OpenStreetMap that is no trail's: a parkrun's course, or a warning a mapper wrote where the
 * name goes ("Forest Buzzard (caution)"). Only what is plain from the name alone: 'Danger Point' is a
 * place, and whether a road or a promenade is a walk is for a person to say (tools/network/<region>-osm-drop.json).
 * The path itself stays drawn on the map.
 */
export const notATrail = (name: string): boolean =>
  /\bpark ?run\b(?!-)/i.test(name) || /\((?:caution|warning|danger|closed)\b[^)]*\)|^(?:caution|warning|danger)\s*[:!–-]|^no entry\b/i.test(name);

export function trailRoutes(args: {
  networks: NetworkInput[];
  shapes: FeatureCollection<Polygon, { areaId: string; parent: string | null }>;
  guides: RouteIndexEntry[];
  sameAs: Record<string, number>;
  /** Guide id → the named OSM path (its way id) that is the same route under another name, confirmed by the owner. */
  samePath?: Record<string, number>;
  /** Guide id → what its line, taken from OSM, leaves out of the route (data/route-line-gaps.json). */
  gaps?: Record<string, { text: string }>;
  notes: Record<string, TrailNote[]>;
  /** A title for a network route whose OSM name a reader would not say ('FarmersCliffsWalkMiddle'), by route id. */
  titles?: Record<string, string>;
  /** Which way an OSM line is walked where the climbing rule is wrong (data/route-direction.json). */
  direction?: RouteDirection;
}): TrailsResult {
  const { networks, shapes, guides, sameAs, notes } = args;
  const titles = args.titles ?? {};
  const direction: RouteDirection = { keep: args.direction?.keep ?? {}, reverse: args.direction?.reverse ?? {} };
  const directed = new Set<string>();
  const areaNames = areaNamesOf(guides);
  const byRelation = new Map<number, string>();
  for (const [gid, rel] of Object.entries(sameAs)) byRelation.set(rel, gid);
  const byWay = new Map<number, string>();
  for (const [gid, w] of Object.entries(args.samePath ?? {})) {
    if (!guides.some((g) => g.id === gid)) throw new Error(`A path is said to be the guide route ${gid}, which the guide does not have`);
    byWay.set(w, gid);
  }
  const pathsMet = new Set<number>();
  const gapsMet = new Set<string>();

  const result: TrailsResult = { entries: [], content: [], lines: [], merged: new Map(), aliases: new Map(), mergedStats: new Map(), routeOf: new Map() };
  // An OSM route two overlapping regions both hold is one route.
  const made = new Set<string>();
  for (const { regionId, features } of networks) {
    const box = REGIONS.find((r) => r.id === regionId)?.bbox;
    const inRegion = (g: RouteIndexEntry) =>
      !!box && !!g.coords && g.coords.lon >= box.west && g.coords.lon <= box.east && g.coords.lat >= box.south && g.coords.lat <= box.north;
    const routeOf = new Map<string, string>();
    result.routeOf.set(regionId, routeOf);
    const groups = new Map<string, NetFeature[]>();
    for (const f of features) {
      const key = String(f.properties.route ?? f.properties.id);
      groups.set(key, [...(groups.get(key) ?? []), f]);
    }
    for (const [key, group] of groups) {
      const p = group[0].properties;
      const name = String(p.name ?? key);
      const rel = typeof p.osmRelation === 'number' ? p.osmRelation : null;
      // A named OSM path (tools/network/osm_named_paths.py), not a route relation.
      const way = rel == null && typeof p.osmWay === 'number' ? p.osmWay : null;
      const fromOsm = rel != null || way != null;
      // Confirmed as a guide route under another name: it merges as a relation does, facts, notes and name.
      const samePath = way != null ? byWay.get(way) : undefined;
      if (samePath) pathsMet.add(way!);
      if (way != null && !samePath) {
        // The guide route of that name here is the route. The path is rarely all of it, so it adds
        // nothing: as a leg of the guide route it would answer taps anywhere on the guide's line.
        if (guides.some((g) => sameRouteName(g.title, name) && inRegion(g))) continue;
      }
      // The same route in the guide: an exact title, or one the user confirmed.
      const guideId =
        way != null ? samePath :
        (rel != null ? byRelation.get(rel) : undefined) ??
        guides.find((g) => sameRouteName(g.title, name))?.id;
      const id = guideId ?? (rel != null ? `osm-${rel}` : way != null ? `osm-way-${way}` : `${regionId}--${key}`);
      const pieces = group.map((f) => f.geometry.coordinates);
      const chained = chain(pieces);
      const small = chained.slice(1).reduce((sum, c) => sum + lengthM(c), 0) <= SMALL_REST * lengthM(chained[0]);
      // The app's own legs are in walking order, so each stretch is part of the walk. An OSM route's
      // pieces are in any order, side paths among them: the walk is found in them, unless what is not
      // on the longest stretch is only scraps.
      const { legs, sides, sideM } = !fromOsm ? { legs: chained, sides: [], sideM: 0 }
        : small ? { legs: chained.slice(0, 1), sides: chained.slice(1), sideM: 0 }
        : wayThrough(chained);
      // OSM's way order is not the order anyone walks: the main leg is turned to be walked as written.
      if (fromOsm) {
        directed.add(id);
        legs[0] = walkingOrder(legs[0], id, direction);
      }
      // The plan and profile follow the main leg; every other line draws.
      const main = legs[0];
      const stretches = [...legs, ...sides];
      const measured = fromOsm ? [main, ...legs.slice(1).map((s) => (runsDownhill(s) ? [...s].reverse() : s))] : legs;
      const sidePaths = sideM > SMALL_REST * legs.reduce((sum, s) => sum + lengthM(s), 0) ? Math.round(sideM) : 0;
      const piecesAre: LinePieces | null = legs.length > 1 ? 'apart' : sidePaths ? 'joined' : null;
      const heights = measured.every((s) => s.every((x) => x.length === 3));
      const measure = (fn: (c: Point3[]) => number | null) => {
        const each = heights ? measured.map((s) => fn(s.filter(isPoint3))) : [null];
        return each.some((v) => v == null) ? null : Math.round(each.reduce<number>((sum, v) => sum + v!, 0));
      };
      const lineStats: RouteLineStats = {
        distanceM: Math.round(measured.reduce((sum, s) => sum + lengthM(s), 0)),
        ascentM: measure(totalAscentM), descentM: measure(totalDescentM),
        ...(piecesAre ? { pieces: piecesAre } : {}),
        ...(sidePaths ? { sideM: sidePaths } : {})
      };
      const note = noteFor(notes[regionId] ?? [], { osmRelation: rel, osmWay: way });
      const approxLegs = group.map((f) => f.properties.basis === 'approximate');
      // Any guessed leg makes the whole drawn line dashed: a guess is never shown as a mapped path.
      const basis: Basis = approxLegs.some(Boolean) ? 'approximate' : 'mapped';
      const extra: TrailExtra = {
        osmRelation: rel,
        ...(way != null ? { osmWay: way } : {}),
        difficulty: SAC[String(p.sac)] ?? null,
        basis: String(p.routeBasis ?? p.basis ?? 'osm'),
        descentM: lineStats.descentM ?? null,
        legs: !fromOsm
          ? group.map((f, i) => ({
              from: (f.properties.from as string) ?? null,
              to: (f.properties.to as string) ?? null,
              note: (f.properties.note as string) ?? null,
              approximate: approxLegs[i]
            }))
          : [],
        sourceText: !fromOsm && typeof p.source === 'string' ? p.source : null,
        notes: note ? [{ text: note.text, sources: note.sources }] : [],
        links: linksOf(p),
        lineFromOsm: false
      };

      routeOf.set(key, id);
      if (fromOsm && !guideId) {
        if (made.has(id)) continue;
        made.add(id);
      }
      const guideEntry = guideId ? guides.find((g) => g.id === guideId) : undefined;
      if (guideEntry) {
        const gap = !guideEntry.hasLine ? args.gaps?.[guideId!]?.text : undefined;
        if (gap) gapsMet.add(guideId!);
        result.merged.set(guideId!, { ...extra, lineFromOsm: !guideEntry.hasLine, ...(gap ? { notDrawn: gap } : {}) });
        // Only a name the network gives: without one, `name` is the group's key, not a name.
        if (p.name != null && !sameRouteName(name, guideEntry.title)) result.aliases.set(guideId!, [...new Set([...(result.aliases.get(guideId!) ?? []), name])]);
        if (!guideEntry.hasLine) {
          result.lines.push(...linesOf(guideId!, stretches, basis));
          result.mergedStats.set(guideId!, lineStats);
        }
        continue;
      }

      const mid = midpoint(pieces);
      const area = areaPathAt(mid, shapes, areaNames, regionId);
      const entry: RouteEntry = {
        id, title: titles[id] ?? name, area,
        coords: { lat: mid[1], lon: mid[0], zoom: 14 },
        coordsSource: 'line', coordsAccuracyM: null, coordsOsm: null,
        mentionedPaths: [], hasLine: true,
        grade: null, gradeSource: null, graded: false, time: null, heightGain: null, isFullEntry: false,
        source: fromOsm ? 'openstreetmap' : 'kaapspoor',
        difficulty: extra.difficulty
      };
      result.entries.push(entry);
      result.content.push({
        ...entry, sections: {}, description: '', related: [], attachments: [], photoCount: 0,
        sourceUrl: rel != null ? `https://www.openstreetmap.org/relation/${rel}` : way != null ? `https://www.openstreetmap.org/way/${way}` : '',
        segments: [{ segmentId: mainSegment(id), role: 'main', name: null, note: null }],
        lineStats,
        trail: extra
      });
      result.lines.push(...linesOf(id, stretches, basis));
    }
  }
  const unused = Object.keys(titles).filter((id) => !result.entries.some((e) => e.id === id));
  if (unused.length) throw new Error(`Route titles are written for routes the networks do not make: ${unused.join(', ')}`);
  const unmet = [...byWay].filter(([w]) => !pathsMet.has(w)).map(([w, gid]) => `${gid} (way ${w})`);
  if (unmet.length) throw new Error(`Paths said to be guide routes are not among the networks' named paths: ${unmet.join(', ')}`);
  const idle = Object.keys(args.gaps ?? {}).filter((id) => !gapsMet.has(id));
  if (idle.length) throw new Error(`Line gaps are written for routes that take no line from OSM: ${idle.join(', ')}`);
  const undirected = [...Object.keys(direction.keep), ...Object.keys(direction.reverse)].filter((id) => !directed.has(id));
  if (undirected.length) throw new Error(`Route directions are written for routes the networks do not make from OSM: ${undirected.join(', ')}`);
  return result;
}

/** Ids of OSM routes whose line is walked in OSM's order though it runs downhill (`keep`), or turned though it does not (`reverse`), each with the reason. */
export interface RouteDirection {
  keep: Record<string, string>;
  reverse: Record<string, string>;
}

/**
 * Whether a line runs downhill: it drops at least twice what it climbs, and at least 50 m more.
 * A line without heights, or whose heights cannot be measured, never does.
 */
export function runsDownhill(line: number[][]): boolean {
  if (line.length < 2 || !line.every((c) => c.length === 3)) return false;
  const pts = line.filter(isPoint3);
  const up = totalAscentM(pts);
  const down = totalDescentM(pts);
  // Heights the DEM could not give (null): nothing is known about which way it runs.
  if (up == null || down == null) return false;
  return down >= 2 * up && down - up >= 50;
}

/**
 * A line in the order it is walked. An OSM way's order is whichever way the mapper drew it, so a
 * line that runs downhill is turned to climb: a hike's write-up starts at the bottom, at the road
 * or the parking, far more often than at the top. `direction.keep` lists the lines whose write-up
 * or name walks them downhill (a kloof, a walk-in to a hut, 'X to Y'); `direction.reverse` lists
 * lines the rule leaves alone but the write-up walks the other way. A stale entry, one that no
 * longer changes anything, throws, so the list never outlives the lines it was written for.
 */
export function walkingOrder(line: number[][], id: string, direction: RouteDirection): number[][] {
  const downhill = runsDownhill(line);
  if (id in direction.keep) {
    if (!downhill) throw new Error(`Route direction: ${id} is kept in OSM's order, but its line no longer runs downhill`);
    return line;
  }
  if (id in direction.reverse) {
    if (downhill) throw new Error(`Route direction: ${id} is listed to reverse, but the climbing rule already turns it`);
    return [...line].reverse();
  }
  return downhill ? [...line].reverse() : line;
}

/** How a network route's drawn line was placed: on mapped ways or a recorded track, or partly guessed. */
type Basis = 'approximate' | 'mapped';

const mainSegment = (routeId: string) => `${routeId}/main/main`;

/** The main stretch as the route's one plan segment; every other stretch as a plain line of the route. */
function linesOf(routeId: string, stretches: number[][][], basis: Basis): TrailLine[] {
  return stretches.map((coordinates, i) => ({
    type: 'Feature',
    properties: i === 0 ? { routeId, segmentId: mainSegment(routeId), role: 'main', basis } : { routeId, basis },
    geometry: { type: 'LineString', coordinates }
  }));
}

/** Pieces joined where one ends within 30 m of the next's start or end, longest stretch first. */
export function chain(pieces: number[][][]): number[][][] {
  const out: number[][][] = [];
  for (const p of pieces) {
    const last = out[out.length - 1];
    if (last && gapM(last[last.length - 1], p[0]) < JOIN_M) last.push(...p.slice(1));
    else if (last && gapM(last[last.length - 1], p[p.length - 1]) < JOIN_M) last.push(...[...p].reverse().slice(1));
    else out.push([...p]);
  }
  return out.sort((a, b) => lengthM(b) - lengthM(a));
}

/** The rest of an OSM line counts when it is more than this much of the main stretch, as in route-summaries.ts. */
const SMALL_REST = 0.1;

type Network = { type: 'FeatureCollection'; features: NetFeature[] };

/**
 * The guide's index and content with every region's network routes joined in:
 * new entries appended, merged guide routes given their network facts, the
 * lines added, and each network feature told the route it opens (`routeId`).
 */
export function withTrails(args: {
  guide: { index: RouteIndexEntry[]; content: RouteContent[] };
  lines: { features: unknown[] };
  shapes: FeatureCollection<Polygon, { areaId: string; parent: string | null }>;
  regionIds: string[];
  readNetwork: (regionId: string) => Network;
  notes: Record<string, TrailNote[]>;
  sameAs: Record<string, number>;
  samePath?: Record<string, number>;
  gaps?: Record<string, { text: string }>;
  titles?: Record<string, string>;
  direction?: RouteDirection;
}) {
  const dropped = new Set<string>();
  const raw = new Map(args.regionIds.map((id) => {
    const fc = args.readNetwork(id);
    const features = fc.features.filter(({ properties: p }) => {
      const from = typeof p.osmRelation === 'number' ? `osm-${p.osmRelation}` : typeof p.osmWay === 'number' ? `osm-way-${p.osmWay}` : null;
      if (from === null || !notATrail(String(p.name ?? ''))) return true;
      dropped.add(from);
      return false;
    });
    return [id, { ...fc, features }];
  }));
  const t = trailRoutes({
    networks: [...raw].map(([regionId, fc]) => ({ regionId, features: fc.features })),
    shapes: args.shapes, guides: args.guide.index, sameAs: args.sameAs, samePath: args.samePath, gaps: args.gaps, notes: args.notes, titles: args.titles, direction: args.direction
  });
  const index = args.guide.index.map((e) => {
    const extra = t.merged.get(e.id);
    const aliases = t.aliases.get(e.id);
    if (!extra) return aliases ? { ...e, aliases } : e;
    return { ...e, difficulty: extra.difficulty, hasLine: e.hasLine || t.mergedStats.has(e.id), ...(aliases ? { aliases } : {}) };
  });
  const content = args.guide.content.map((c) => {
    const extra = t.merged.get(c.id);
    if (!extra) return c;
    const stats = t.mergedStats.get(c.id);
    const drawn = stats
      ? { hasLine: true, lineStats: stats, segments: [{ segmentId: mainSegment(c.id), role: 'main' as const, name: null, note: null }] }
      : {};
    return { ...c, difficulty: extra.difficulty, trail: extra, ...drawn };
  });
  const networks = new Map<string, Network>();
  for (const [id, fc] of raw) {
    const routeOf = t.routeOf.get(id)!;
    networks.set(id, {
      ...fc,
      features: fc.features.map((f) => ({
        ...f,
        properties: { ...f.properties, routeId: routeOf.get(String(f.properties.route ?? f.properties.id)) }
      }))
    });
  }
  return {
    index: [...index, ...t.entries],
    content: [...content, ...t.content],
    allLines: { ...args.lines, features: [...args.lines.features, ...t.lines] },
    networks,
    /** The ids of the OpenStreetMap routes left out for their names (notATrail). */
    dropped: [...dropped]
  };
}
