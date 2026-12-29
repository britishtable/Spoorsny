/**
 * Navigate here, along the region's network: from the hiker to a point over the lines the
 * build tool made (mapped ways solid, terrain guesses dashed), never over a path made up here.
 * Where either end is off the network, the gap is a straight piece, and says so.
 */
import { buildGraph, haversineM, nodeKey, routeEdges, snapToGraph, type Point } from './snap';
import { formatDistance, locateOnLine, pointAtDistance, totalAscentM, totalDescentM, type Point3 } from './profile';
import { formatDuration, NO_PACE } from './trip-progress';
import { walkS } from './walking-time';
import { pointReadout } from './guidance';

export type P3 = [number, number, number?];
export type Basis = 'osm' | 'track' | 'approximate' | 'straight';
export interface TrailNet { lines: P3[][]; bases: Basis[]; heights: Map<string, number> }
export interface RoutePiece { basis: Basis; coords: P3[] }
export type TrailRoute =
  | { kind: 'route'; pieces: RoutePiece[]; walkM: number; climbM: number; descentM: number; offLineM: number; rejoin: { lon: number; lat: number } | null }
  | { kind: 'straight'; reason: 'no-path' | 'far' | 'near' };

/** Within this of a line, the hiker is on it. */
export const ON_LINE_M = 75;
/** Line ends this close to another line meet it: routes built leg by leg through one landmark. */
export const JOIN_M = 25;
/** A target further than this from every line gets a straight last piece. */
export const TARGET_GAP_M = 30;
/** Either end further than this from every line: the network is no help, guide straight. */
export const FAR_M = 2000;

type LL = { lon: number; lat: number };
const ground = (p: P3): Point => [p[0], p[1]];

/** The nearest point on segment ab to p, planar with longitude scaled: segments here are short. */
function foot(p: P3, a: P3, b: P3): { point: P3; t: number } {
  const k = Math.cos((p[1] * Math.PI) / 180);
  const ax = (a[0] - p[0]) * k, ay = a[1] - p[1];
  const dx = (b[0] - a[0]) * k, dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], t };
}

/**
 * Bridges each line end that stops short of another line (more than a metre, at most `withinM`):
 * the other line gains the foot point as a vertex, and a two-point bridge of the end's own basis
 * joins them. Ends already on another line (the graph merges points a metre apart) are left.
 */
export function joinEnds(lines: P3[][], bases: Basis[], withinM = JOIN_M): { lines: P3[][]; bases: Basis[] } {
  return finish(joinSteps(lines, bases, withinM));
}

/** Runs steps to the end at once. */
function finish<T>(steps: Generator<void, T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

function* joinSteps(lines: P3[][], bases: Basis[], withinM: number): Generator<void, { lines: P3[][]; bases: Basis[] }> {
  const out = lines.map((l) => [...l]);
  const outBases = [...bases];
  const n = lines.length;
  for (let i = 0; i < n; i++) {
    for (const end of [lines[i][0], lines[i].at(-1)]) {
      if (!end) continue;
      yield;
      // Segments wholly outside this box around the end are too far to join, and are most of them:
      // measuring every one took seconds on a region the size of Cape Town.
      const dLat = withinM / 110_000;
      const dLon = dLat / Math.cos((end[1] * Math.PI) / 180);
      const [w, e, so, no] = [end[0] - dLon, end[0] + dLon, end[1] - dLat, end[1] + dLat];
      let best: { j: number; seg: number; point: P3; d: number } | null = null;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const l = out[j];
        for (let s = 1; s < l.length; s++) {
          const a = l[s - 1];
          const b = l[s];
          if ((a[0] < w && b[0] < w) || (a[0] > e && b[0] > e) || (a[1] < so && b[1] < so) || (a[1] > no && b[1] > no)) continue;
          const f = foot(end, a, b);
          const d = haversineM(ground(end), ground(f.point));
          if (!best || d < best.d) best = { j, seg: s, point: f.point, d };
        }
      }
      if (!best || best.d <= 1 || best.d > withinM) continue;
      const l = out[best.j];
      const onVertex = [l[best.seg - 1], l[best.seg]].find((v) => haversineM(ground(v), ground(best!.point)) <= 1);
      if (!onVertex) l.splice(best.seg, 0, best.point);
      out.push([end, onVertex ?? best.point]);
      outBases.push(bases[i]);
    }
  }
  return { lines: out, bases: outBases };
}

/** The region network, ready to route on: its lines, their bases, their heights, ends joined. */
export function trailNet(fc: NetworkFile): TrailNet {
  return finish(trailNetSteps(fc));
}

export interface NetworkFile {
  features: { properties: { basis?: string } | null; geometry: { type: string; coordinates: unknown } }[];
}

/** The same in steps, for a page that must stay usable meanwhile. */
export function* trailNetSteps(fc: NetworkFile): Generator<void, TrailNet> {
  const lines: P3[][] = [];
  const bases: Basis[] = [];
  const heights = new Map<string, number>();
  for (const f of fc.features) {
    const g = f.geometry;
    const parts = g.type === 'LineString' ? [g.coordinates as number[][]]
      : g.type === 'MultiLineString' ? (g.coordinates as number[][][]) : [];
    const b = f.properties?.basis;
    const basis: Basis = b === 'osm' || b === 'track' ? b : 'approximate';
    for (const part of parts) {
      if (part.length < 2) continue;
      lines.push(part.map((c) => [c[0], c[1]] as P3));
      bases.push(basis);
      for (const c of part) if (Number.isFinite(c[2])) heights.set(nodeKey([c[0], c[1]]), c[2]);
      yield;
    }
  }
  return { heights, ...(yield* joinSteps(lines, bases, JOIN_M)) };
}

function lengthM(coords: P3[]): number {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += haversineM(ground(coords[i - 1]), ground(coords[i]));
  return m;
}

/** Heights on every coordinate: the network's where it has one, else interpolated along the way. */
function withHeights(pieces: RoutePiece[], heights: Map<string, number>): RoutePiece[] {
  const flat: { p: P3; along: number; z?: number }[] = [];
  let along = 0;
  let prev: P3 | null = null;
  for (const piece of pieces) {
    for (const p of piece.coords) {
      if (prev) along += haversineM(ground(prev), ground(p));
      flat.push({ p, along, z: heights.get(nodeKey(ground(p))) });
      prev = p;
    }
  }
  const known = flat.filter((x) => x.z !== undefined);
  if (!known.length) return pieces;
  let k = 0;
  for (const x of flat) {
    if (x.z !== undefined) continue;
    while (k < known.length - 1 && known[k + 1].along <= x.along) k++;
    const a = known[k];
    const b = known[k + 1];
    if (x.along <= a.along || !b) x.z = a.z;
    else x.z = a.z! + ((b.z! - a.z!) * (x.along - a.along)) / (b.along - a.along || 1);
  }
  let i = 0;
  return pieces.map((piece) => ({
    basis: piece.basis,
    coords: piece.coords.map(() => {
      const x = flat[i++];
      return [x.p[0], x.p[1], x.z] as P3;
    })
  }));
}

/** The way from the hiker to a target over the network, or why there is none. */
export function routeToTarget(net: TrailNet, from: LL, to: LL): TrailRoute {
  // A fresh graph every time: snapping splits edges, and those splits must not pile up.
  const graph = buildGraph(net.lines.map((l) => l.map(ground)), net.bases);
  const start = snapToGraph(graph, [from.lon, from.lat], FAR_M);
  const end = start && snapToGraph(graph, [to.lon, to.lat], FAR_M);
  if (!start || !end) return { kind: 'straight', reason: 'far' };
  // Nearer the target than any line, or both meeting the line at one point: the lines are no
  // help for the last stretch, and sending the hiker back to one would point away from it.
  if (haversineM([from.lon, from.lat], [to.lon, to.lat]) <= start.distanceM) return { kind: 'straight', reason: 'near' };
  const walk = routeEdges(graph, start.key, end.key);
  if (!walk) return { kind: 'straight', reason: 'no-path' };
  if (!walk.tags.length) return { kind: 'straight', reason: 'near' };

  const pieces: RoutePiece[] = [];
  for (let i = 0; i < walk.tags.length; i++) {
    const basis = (walk.tags[i] ?? 'approximate') as Basis;
    const last = pieces.at(-1);
    if (last && last.basis === basis) last.coords.push(walk.coords[i + 1]);
    else pieces.push({ basis, coords: [walk.coords[i], walk.coords[i + 1]] });
  }
  const offLineM = start.distanceM;
  const rejoin = offLineM > ON_LINE_M ? { lon: start.point[0], lat: start.point[1] } : null;
  if (rejoin) pieces.unshift({ basis: 'straight', coords: [[from.lon, from.lat], start.point] });
  if (end.distanceM > TARGET_GAP_M) pieces.push({ basis: 'straight', coords: [end.point, [to.lon, to.lat]] });

  const elevated = withHeights(pieces, net.heights);
  const walkM = elevated.reduce((s, p) => s + lengthM(p.coords), 0);
  const line = elevated.flatMap((p) => p.coords).map((c) => (c[2] === undefined ? [c[0], c[1]] : c) as Point3);
  const [climbM, descentM] = [totalAscentM(line), totalDescentM(line)].map((m) => Math.round((m ?? 0) / 10) * 10);
  return { kind: 'route', pieces: elevated, walkM, climbM, descentM, offLineM, rejoin };
}

/** How far ahead along the route the arrow aims: the way to walk now, not the far landmark. */
export const AIM_AHEAD_M = 150;

const flat = (coords: P3[]): Point3[] => coords.map((c) => [c[0], c[1]]);

/**
 * The point `aheadM` along the line past where the hiker is on it, clamped to its end. Where a
 * line passes the same ground twice, `prevAlongM` (the hiker's last place on it) picks the pass.
 */
export function aimPoint(coords: P3[], fix: LL, aheadM = AIM_AHEAD_M, prevAlongM: number | null = null): LL {
  const line = flat(coords);
  const here = locateOnLine(line, [fix.lon, fix.lat], prevAlongM);
  const [lon, lat] = pointAtDistance(line, (here?.alongM ?? 0) + aheadM);
  return { lon, lat };
}

export interface PointGuide { headline: string; detail: string; aim: LL }

const WHY: Record<'no-path' | 'far' | 'near', string> = {
  near: 'Close by: straight line',
  'no-path': 'No mapped way there: straight line only',
  far: 'Too far from the mapped lines: straight line only'
};

/** What the strip says while guiding to a point, and where its arrow aims. */
export function pointGuide(route: TrailRoute | null, fix: LL, target: LL, pace: number): PointGuide {
  const read = pointReadout(fix, target);
  if (!route || route.kind === 'straight') {
    return { headline: `${read.distance} ${read.bearing}`, detail: route ? WHY[route.reason] : '', aim: target };
  }
  const straight = `straight ${read.distance}, ${read.bearing}`;
  if (route.rejoin) {
    const back = pointReadout(fix, route.rejoin);
    const rest = route.walkM - lengthM(route.pieces[0].coords);
    return {
      headline: `Off the line: ${formatDistance(route.offLineM)} to rejoin, ${back.bearing}`,
      detail: `then ${formatDistance(rest)} · +${route.climbM} m · ${straight}`,
      aim: route.rejoin
    };
  }
  const time = formatDuration(walkS({ distanceM: route.walkM, climbM: route.climbM, descentM: route.descentM }, null, pace));
  return {
    headline: `${formatDistance(route.walkM)} to walk · +${route.climbM} m · ${pace === NO_PACE ? 'allow ' : '~'}${time}`,
    detail: straight,
    aim: aimPoint(route.pieces.flatMap((p, i) => (i ? p.coords.slice(1) : p.coords)), fix)
  };
}
