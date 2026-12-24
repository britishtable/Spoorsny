/**
 * The nearest shelter and way out for the emergency sheet, by how far they are to walk.
 *
 * The walk goes over the same network Navigate here uses (trail-route.ts), worked out from every
 * place at once: afterwards, where the hiker is on it only has to be looked up, so a moving fix
 * costs next to nothing. The work comes as steps (generators), so the sheet stays usable on a slow
 * phone while it goes on: see inSlices.
 */
import { pointReadout } from './guidance';
import { formatDistance } from './profile';
import { haversineM } from './snap';
import { ON_LINE_M, type TrailNet } from './trail-route';

export interface Place {
  name: string;
  lon: number;
  lat: number;
  note?: string;
  /**
   * Where the shortest walks to it leave the network for roads the network does not have, and the
   * metres still to walk from there (tools/exits/join_network.py). Points of the network's own lines.
   */
  joins?: [lon: number, lat: number, metres: number][];
}

/** A shelter further to walk than this is not near: hours on foot, in weather that calls for one. */
export const SHELTER_CAP_M = 10_000;
/** A way out further to walk than this is not near: more than a day on foot on a mountain path. */
export const EXIT_CAP_M = 25_000;
/** Further from every line than this, the network says nothing about the hiker's walk. */
export const NEAR_LINE_M = 300;
/** A place this close to a line is on it: a car park beside the path. */
export const PLACE_LINE_M = 100;

/** Points this close are one point, as in snap.ts. */
const MERGE_M = 1;
const CELL = 1e-5;
/** Steps between two looks at the clock. */
const STEP = 64;
const M_PER_DEG = 111_195;

interface Edge { a: number; b: number; m: number; guess: boolean }
interface Graph {
  lon: number[];
  lat: number[];
  edges: Edge[];
  /** The edges at each point. */
  at: number[][];
  /** The point at a position, or -1. */
  find(lon: number, lat: number): number;
}
/** Per point: metres to walk to the nearest place, which one, and whether part of the way is a guess. */
interface Field { m: Float64Array; place: Int32Array; guess: Uint8Array }
export interface Walks { graph: Graph; shelters: Field; exits: Field }
export interface Walk { place: number; metres: number; gapM: number; guess: boolean }

type LL = { lon: number; lat: number };

function* buildGraph(net: TrailNet): Generator<void, Graph> {
  const cells = new Map<number, number[]>();
  // Only asked whether two points are a metre apart, so one scale for a degree of longitude does.
  const first = net.lines[0]?.[0];
  const kx = M_PER_DEG * Math.cos(((first?.[1] ?? 0) * Math.PI) / 180);
  const cellOf = (cx: number, cy: number) => cx * 1e8 + cy;
  const find = (lon: number, lat: number): number => {
    const cx = Math.round(lon / CELL);
    const cy = Math.round(lat / CELL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const near = cells.get(cellOf(cx + i, cy + j));
      if (near) for (const n of near) if (Math.hypot((g.lon[n] - lon) * kx, (g.lat[n] - lat) * M_PER_DEG) <= MERGE_M) return n;
    }
    return -1;
  };
  const g: Graph = { lon: [], lat: [], edges: [], at: [], find };
  const point = (lon: number, lat: number): number => {
    const have = find(lon, lat);
    if (have >= 0) return have;
    const n = g.lon.push(lon) - 1;
    g.lat.push(lat);
    g.at.push([]);
    const cell = cellOf(Math.round(lon / CELL), Math.round(lat / CELL));
    const here = cells.get(cell);
    if (here) here.push(n);
    else cells.set(cell, [n]);
    return n;
  };
  let steps = 0;
  for (const [i, line] of net.lines.entries()) {
    const guess = net.bases[i] === 'approximate';
    let a = -1;
    for (const c of line) {
      const b = point(c[0], c[1]);
      if (a >= 0 && a !== b) link(g, a, b, haversineM([g.lon[a], g.lat[a]], [g.lon[b], g.lat[b]]), guess);
      a = b;
      if (++steps % STEP === 0) yield;
    }
  }
  return g;
}

function link(g: Graph, a: number, b: number, m: number, guess: boolean): void {
  const e = g.edges.push({ a, b, m, guess }) - 1;
  g.at[a].push(e);
  g.at[b].push(e);
}

interface Foot { edge: number; t: number; gapM: number }

/** The nearest point of any line to `p`, among the edges `may` allows, or null when none is within `withinM`. */
function footOn(g: Graph, p: LL, withinM: number, may?: (e: Edge) => boolean): Foot | null {
  // Planar, with longitude scaled: over these few hundred metres the error is centimetres.
  const kx = M_PER_DEG * Math.cos((p.lat * Math.PI) / 180);
  const ky = M_PER_DEG;
  let best = withinM * withinM;
  let found: Foot | null = null;
  for (let i = 0; i < g.edges.length; i++) {
    const e = g.edges[i];
    const ay = (g.lat[e.a] - p.lat) * ky, by = (g.lat[e.b] - p.lat) * ky;
    // Most pieces are wholly north or south of what is near enough.
    if ((ay > withinM && by > withinM) || (ay < -withinM && by < -withinM)) continue;
    const ax = (g.lon[e.a] - p.lon) * kx;
    const dx = (g.lon[e.b] - p.lon) * kx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const x = ax + t * dx, y = ay + t * dy;
    const d2 = x * x + y * y;
    if (d2 <= best && (!may || may(e))) {
      best = d2;
      found = { edge: i, t, gapM: Math.sqrt(d2) };
    }
  }
  return found;
}

/** The point of the line a place is on, when it is on one: a new point, cut into the line there. */
function placeOn(g: Graph, p: Place): { node: number; metres: number } | null {
  const foot = footOn(g, p, PLACE_LINE_M);
  if (!foot) return null;
  const e = g.edges[foot.edge];
  const metres = foot.gapM;
  if (foot.t === 0) return { node: e.a, metres };
  if (foot.t === 1) return { node: e.b, metres };
  const node = g.lon.push(g.lon[e.a] + (g.lon[e.b] - g.lon[e.a]) * foot.t) - 1;
  g.lat.push(g.lat[e.a] + (g.lat[e.b] - g.lat[e.a]) * foot.t);
  g.at.push([]);
  // The first half keeps the edge's place in the list, the second is new.
  const { b, m, guess } = e;
  g.at[b].splice(g.at[b].indexOf(foot.edge), 1);
  g.edges[foot.edge] = { a: e.a, b: node, m: m * foot.t, guess };
  g.at[node].push(foot.edge);
  link(g, node, b, m * (1 - foot.t), guess);
  return { node, metres };
}

/** Shortest walks from every point of the network to its nearest place: Dijkstra from all places at once. */
function* fieldOf(g: Graph, places: Place[], on: ({ node: number; metres: number } | null)[]): Generator<void, Field> {
  const n = g.lon.length;
  const f: Field = { m: new Float64Array(n).fill(Infinity), place: new Int32Array(n).fill(-1), guess: new Uint8Array(n) };
  const heap: { node: number; m: number }[] = [];
  const push = (node: number, m: number) => {
    let i = heap.push({ node, m }) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (heap[up].m <= heap[i].m) break;
      [heap[up], heap[i]] = [heap[i], heap[up]];
      i = up;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let s = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c].m < heap[s].m) s = c;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]];
        i = s;
      }
    }
    return top;
  };
  const start = (i: number, node: number, m: number) => {
    if (node < 0 || m >= f.m[node]) return;
    f.m[node] = m;
    f.place[node] = i;
    push(node, m);
  };
  for (const [i, p] of places.entries()) {
    const own = on[i];
    if (own) start(i, own.node, own.metres);
    for (const [lon, lat, m] of p.joins ?? []) start(i, g.find(lon, lat), m);
  }
  let steps = 0;
  while (heap.length) {
    const { node, m } = pop();
    if (++steps % STEP === 0) yield;
    if (m > f.m[node]) continue;
    for (const i of g.at[node]) {
      const e = g.edges[i];
      const other = e.a === node ? e.b : e.a;
      if (m + e.m < f.m[other]) {
        f.m[other] = m + e.m;
        f.place[other] = f.place[node];
        f.guess[other] = f.guess[node] || e.guess ? 1 : 0;
        push(other, m + e.m);
      }
    }
  }
  return f;
}

export function* walkSteps(net: TrailNet, shelters: Place[], exits: Place[]): Generator<void, Walks> {
  const graph = yield* buildGraph(net);
  function* on(places: Place[]) {
    const out: ReturnType<typeof placeOn>[] = [];
    for (const p of places) {
      out.push(placeOn(graph, p));
      yield;
    }
    return out;
  }
  const [s, e] = [yield* on(shelters), yield* on(exits)];
  return { graph, shelters: yield* fieldOf(graph, shelters, s), exits: yield* fieldOf(graph, exits, e) };
}

/** Runs steps in short slices, letting the page draw and take taps in between. Null when cancelled. */
export async function inSlices<T>(steps: Generator<void, T>, cancelled = () => false, sliceMs = 12): Promise<T | null> {
  for (;;) {
    const until = performance.now() + sliceMs;
    do {
      const r = steps.next();
      if (r.done) return r.value;
    } while (performance.now() < until);
    await new Promise((next) => setTimeout(next, 0));
    if (cancelled()) return null;
  }
}

/** The walk from a position to the nearest place of a list; null when no mapped way leads to one, 'off' when the position is away from every line. */
export function walkFrom(w: Walks, list: 'shelters' | 'exits', from: LL): Walk | 'off' | null {
  const { graph: g, [list]: f } = w;
  const reached = (e: Edge) => f.place[e.a] >= 0;
  // The nearest line is the one the hiker is on; a nearer way over to another could be down a cliff.
  // Only where it leads nowhere (a stub the map has not joined up) does the next line underfoot count.
  let foot = footOn(g, from, NEAR_LINE_M);
  if (!foot) return 'off';
  if (!reached(g.edges[foot.edge])) foot = footOn(g, from, ON_LINE_M, reached);
  if (!foot) return null;
  const e = g.edges[foot.edge];
  const viaA = f.m[e.a] + e.m * foot.t;
  const viaB = f.m[e.b] + e.m * (1 - foot.t);
  const [end, m] = viaA <= viaB ? [e.a, viaA] : [e.b, viaB];
  return { place: f.place[end], metres: m + foot.gapM, gapM: foot.gapM, guess: !!f.guess[end] || e.guess };
}

export interface Named {
  place: Place;
  bearing: string;
  /** How far, and what that is a measure of. */
  how: string;
  /** The same for a text message: the distance and its kind alone. */
  brief: string;
}
export type Nearest = Named | 'none' | null;

/**
 * What to name from a list. `walks` is undefined while the walks are being worked out, and null
 * when they cannot be (the network could not be read).
 *
 * A place no mapped way leads to is named only when there is no place that can be walked to: the
 * nearest in a straight line can be at the top of the cliff.
 */
export function nearestOf(places: Place[], from: LL, capM: number, list: 'shelters' | 'exits', walks: Walks | null | undefined): Nearest {
  let straight: { place: Place; metres: number; bearing: string } | null = null;
  for (const place of places) {
    const r = pointReadout(from, place);
    if (!straight || r.metres < straight.metres) straight = { place, metres: r.metres, bearing: r.bearing };
  }
  // No walk is shorter than its straight line.
  if (!straight || straight.metres > capM) return 'none';
  const far = formatDistance(straight.metres);
  const inLine = (after: string): Named => ({ place: straight.place, bearing: straight.bearing, how: `${far} in a straight line${after}`, brief: `${far} in a straight line` });
  // Standing at it, near enough.
  if (straight.metres <= ON_LINE_M) return { place: straight.place, bearing: straight.bearing, how: far, brief: far };
  if (walks === undefined) return inLine('; measuring the walk…');
  if (walks === null) return inLine('');
  const walk = walkFrom(walks, list, from);
  if (!walk) return inLine('; no mapped path');
  if (walk === 'off') return inLine('; too far from the mapped paths to measure the walk');
  if (walk.metres > capM) return 'none';
  const place = places[walk.place];
  const onFoot = `${formatDistance(walk.metres)} on foot`;
  const how = onFoot
    + (walk.gapM > ON_LINE_M ? `, the first ${formatDistance(walk.gapM)} in a straight line to the path` : '')
    + (walk.guess ? '; part of the way is a guess, not a mapped path' : '');
  return { place, bearing: pointReadout(from, place).bearing, how, brief: onFoot };
}

/** What the sheet says when nothing on a list is near. */
export const noneNear = (what: 'shelter' | 'way out', capM: number) =>
  `No ${what} known within ${capM / 1000} km on foot along the mapped paths.`;
