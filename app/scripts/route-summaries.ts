/**
 * A short summary of each route with a drawn line, worked out from our own data: its line and
 * heights, the region's names and landmarks, the trail tiles' paths and waterways and, where the
 * network inputs are at hand, OSM's surface tags. Nothing is fetched and nothing else is claimed.
 *
 *   npm run build:data && npm run summaries -- [--tiles <dir>] [region...]
 *
 * Writes data/route-summaries-<region>.json, which is committed. Cape Town has written guides and
 * is left out, as are multi-day hikes, whose days say it.
 */
import { open, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAC } from '../src/lib/map/network';
import { cumulativeDistanceM, groundHeights, totalAscentM, type Point3 } from '../src/lib/map/profile';

type Position = number[];
export interface Way { tags: Record<string, unknown>; coords: Position[] }
export interface Spot { name: string; kind: string; lon: number; lat: number }
export interface Line { properties: { routeId: string; role?: string }; geometry: { coordinates: Position[] } }
export interface Passed { name: string; over: boolean }
export interface Crossing { name: string; intermittent: boolean }
export interface Tagged {
  /** The line's length, metres. */
  total: number;
  /** tag → value → metres of the line whose nearest way says so. */
  values: Record<string, Record<string, number>>;
}
export interface Profile { climbing: 'first' | 'second' | 'steady' | 'little'; highM: number; at: number }
export interface Facts {
  shape: 'loop' | 'retrace' | 'open';
  start: string | null;
  end: string | null;
  /** The line read is only the longest piece of the mapped one. */
  pieces: boolean;
  profile: Profile | null;
  places: Passed[];
  crossed: Crossing[];
  water: string[];
  routes: string[];
  paths: Tagged;
  surface: Tagged | null;
}

export const BASIS = 'From OpenStreetMap paths and tags and the height model; not checked on the ground.';

// ---- geometry ----

const M_PER_DEG = 111_320;
/** Metres on a flat sheet around `lat0`, good to a fraction of a percent over a route. */
const flat = (lat0: number) => {
  const k = Math.cos((lat0 * Math.PI) / 180) * M_PER_DEG;
  return (p: Position): [number, number] => [p[0] * k, p[1] * M_PER_DEG];
};
const metres = (a: Position, b: Position) => {
  const xy = flat((a[1] + b[1]) / 2);
  const [p, q] = [xy(a), xy(b)];
  return Math.hypot(q[0] - p[0], q[1] - p[1]);
};
const lengthM = (c: Position[]) => c.reduce((sum, p, i) => (i ? sum + metres(c[i - 1], p) : 0), 0);

export interface Sample { at: Position; along: number; step: number }

/** Points down the middle of equal stretches of about `stepM`, each standing for its stretch. */
export function resample(coords: Position[], stepM = 10): Sample[] {
  const out: Sample[] = [];
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]];
    const d = metres(a, b);
    if (d === 0) continue;
    const n = Math.ceil(d / stepM);
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      out.push({ at: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], along: walked + t * d, step: d / n });
    }
    walked += d;
  }
  return out;
}

/** Segments kept by grid square, so the one nearest a point is found without reading them all. */
class SegmentIndex<T> {
  private cells = new Map<string, { a: Position; b: Position; of: T }[]>();
  private static CELL = 0.001; // about 100 m: more than any distance asked for

  constructor(items: Iterable<{ coords: Position[]; of: T }>) {
    const C = SegmentIndex.CELL;
    for (const { coords, of } of items) {
      for (let i = 1; i < coords.length; i++) {
        const [a, b] = [coords[i - 1], coords[i]];
        for (let x = Math.floor(Math.min(a[0], b[0]) / C); x <= Math.floor(Math.max(a[0], b[0]) / C); x++) {
          for (let y = Math.floor(Math.min(a[1], b[1]) / C); y <= Math.floor(Math.max(a[1], b[1]) / C); y++) {
            const key = `${x},${y}`;
            const list = this.cells.get(key);
            if (list) list.push({ a, b, of });
            else this.cells.set(key, [{ a, b, of }]);
          }
        }
      }
    }
  }

  /** The owners of the segments within `maxM` of `p`, with how far each is. */
  near(p: Position, maxM: number): { of: T; d: number }[] {
    const C = SegmentIndex.CELL;
    const [cx, cy] = [Math.floor(p[0] / C), Math.floor(p[1] / C)];
    const xy = flat(p[1]);
    const [px, py] = xy(p);
    const out: { of: T; d: number }[] = [];
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const s of this.cells.get(`${x},${y}`) ?? []) {
          const [ax, ay] = xy(s.a);
          const [bx, by] = xy(s.b);
          const [dx, dy] = [bx - ax, by - ay];
          const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
          if (d <= maxM) out.push({ of: s.of, d });
        }
      }
    }
    return out;
  }
}

/** How far a way may be from the line and still be the ground it walks. */
const MATCH_M = 15;

// ---- the line ----

/** A route's first main segment, else its longest line; `pieces` when the rest of the line is not small. */
export function mainLine(lines: Line[]): { coords: Position[]; pieces: boolean } | null {
  const usable = lines.filter((l) => l.geometry.coordinates.length > 1);
  if (!usable.length) return null;
  const main =
    usable.find((l) => l.properties.role === 'main') ??
    [...usable].sort((a, b) => lengthM(b.geometry.coordinates) - lengthM(a.geometry.coordinates))[0];
  const coords = main.geometry.coordinates;
  const loose = usable.filter((l) => l !== main && !l.properties.role);
  const rest = loose.reduce((sum, l) => sum + lengthM(l.geometry.coordinates), 0);
  return { coords, pieces: rest > 0.1 * lengthM(coords) };
}

/** Ends this close make a loop. */
const LOOP_M = 150;

export function shapeOf(coords: Position[]): Facts['shape'] {
  if (metres(coords[0], coords[coords.length - 1]) > LOOP_M || lengthM(coords) < 3 * LOOP_M) return 'open';
  // A line drawn out and home again ends at its start too: its second half lies on its first.
  const samples = resample(coords);
  const half = samples[samples.length - 1].along / 2;
  const out = new SegmentIndex([{ coords: samples.filter((s) => s.along <= half).map((s) => s.at), of: 0 }]);
  const back = samples.filter((s) => s.along > half);
  return back.filter((s) => out.near(s.at, MATCH_M).length).length >= 0.7 * back.length ? 'retrace' : 'loop';
}

/** How near an end of the line a name must be to be said for it. */
const END_M = 300;

/** The nearest name to an end, taken from the first tier that has one close enough. */
export function endName(point: Position, tiers: Spot[][]): string | null {
  for (const tier of tiers) {
    const near = tier
      .map((s) => ({ name: s.name, d: metres(point, [s.lon, s.lat]) }))
      .filter((s) => s.d <= END_M)
      .sort((a, b) => a.d - b.d)[0];
    if (near) return near.name;
  }
  return null;
}

/** A line that climbs less than this has no half to speak of. */
const LITTLE_M = 60;

export function profileOf(coords: Position[]): Profile | null {
  const points = coords as Point3[];
  if (!points.every((p) => p.length === 3)) return null;
  const ground = groundHeights(points);
  const along = cumulativeDistanceM(points);
  const total = along[along.length - 1];
  let top = 0;
  ground.forEach((p, i) => {
    if (p[2]! > ground[top][2]!) top = i;
  });
  // Cut at half the distance, with a point made there, so a long leg counts on both sides.
  const i = along.findIndex((d) => d >= total / 2);
  const t = (total / 2 - along[i - 1]) / (along[i] - along[i - 1] || 1);
  const mid = [0, 1, 2].map((k) => points[i - 1][k]! + t * (points[i][k]! - points[i - 1][k]!)) as Point3;
  const first = totalAscentM([...points.slice(0, i), mid])!;
  const second = totalAscentM([mid, ...points.slice(i)])!;
  const climb = first + second;
  const climbing = climb < LITTLE_M ? 'little' : first >= 0.65 * climb ? 'first' : second >= 0.65 * climb ? 'second' : 'steady';
  return { climbing, highM: ground[top][2]!, at: total ? along[top] / total : 0 };
}

/** Which kinds are said first when a line passes more places than can be listed. */
const PLACE_RANK = ['peak', 'saddle', 'pass', 'waterfall', 'hut', 'cave', 'viewpoint', 'shelter', 'camp', 'history'];
/** A summit is gone over only when the line is on it. */
const SUMMITS = new Set(['peak', 'saddle', 'rock']);
const PEAK_M = 50;
const PLACE_M = 150;
const MAX_PLACES = 5;
const bare = (name: string) => name.trim().toLowerCase().replace(/^the\s+/, '');

/** The places the line goes over or passes near, in walking order; `said` names are left out. */
export function passed(coords: Position[], spots: Spot[], said: string[] = []): Passed[] {
  const samples = resample(coords);
  const index = new SegmentIndex([{ coords, of: 0 }]);
  const taken = new Set(said.map(bare));
  const found: { name: string; over: boolean; along: number; rank: number }[] = [];
  for (const s of spots) {
    if (taken.has(bare(s.name))) continue;
    const at = [s.lon, s.lat];
    const summit = SUMMITS.has(s.kind);
    const reach = summit ? PEAK_M : PLACE_M;
    // The grid looks one square around, about 90 m: farther places are measured against the samples.
    if (reach <= 90 && !index.near(at, reach).length) continue;
    let best = Infinity;
    let along = 0;
    for (const p of samples) {
      const d = metres(p.at, at);
      if (d < best) [best, along] = [d, p.along];
    }
    if (best > reach + 5) continue;
    taken.add(bare(s.name));
    const rank = PLACE_RANK.indexOf(s.kind);
    found.push({ name: s.name, over: summit, along, rank: rank < 0 ? PLACE_RANK.length : rank });
  }
  return found
    .sort((a, b) => a.rank - b.rank || a.along - b.along)
    .slice(0, MAX_PLACES)
    .sort((a, b) => a.along - b.along)
    .map(({ name, over }) => ({ name, over }));
}

/** Where two straight stretches cross, as a share of the first; null when they do not. */
function cut(a: Position, b: Position, c: Position, d: Position): number | null {
  const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
  if (!den) return null;
  const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
  const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** The named rivers and streams the line crosses, in walking order. */
export function crossings(coords: Position[], waterways: Way[]): Crossing[] {
  const found = new Map<string, Crossing & { order: number }>();
  const xs = coords.map((c) => c[0]);
  const ys = coords.map((c) => c[1]);
  const [w, e, s, n] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (const way of waterways) {
    const name = typeof way.tags.name === 'string' ? way.tags.name.trim() : '';
    if (!name) continue;
    for (let j = 1; j < way.coords.length; j++) {
      const [c, d] = [way.coords[j - 1], way.coords[j]];
      if (Math.max(c[0], d[0]) < w || Math.min(c[0], d[0]) > e || Math.max(c[1], d[1]) < s || Math.min(c[1], d[1]) > n) continue;
      for (let i = 1; i < coords.length; i++) {
        const t = cut(coords[i - 1], coords[i], c, d);
        if (t === null) continue;
        const order = i + t;
        const had = found.get(bare(name));
        const intermittent = way.tags.intermittent === 'yes';
        if (!had) found.set(bare(name), { name, intermittent, order });
        else {
          had.order = Math.min(had.order, order);
          had.intermittent = had.intermittent && intermittent;
        }
      }
    }
  }
  return [...found.values()].sort((a, b) => a.order - b.order).map(({ name, intermittent }) => ({ name, intermittent }));
}

/** The other routes whose lines the line meets, in the order it meets them. */
export function junctionsMet(coords: Position[], title: string, others: { title: string; lines: Position[][] }[]): string[] {
  const index = new SegmentIndex(others.flatMap((o) => o.lines.map((line) => ({ coords: line, of: o.title }))));
  const seen = new Map<string, string>();
  for (const s of resample(coords)) {
    for (const { of } of index.near(s.at, MATCH_M).sort((a, b) => a.d - b.d)) {
      if (bare(of) !== bare(title) && !seen.has(bare(of))) seen.set(bare(of), of);
    }
  }
  return [...seen.values()];
}

/** By length: what the way nearest each stretch of the line says under each of `keys`. */
export function taggedLengths(coords: Position[], ways: Way[], keys: string[]): Tagged {
  const index = new SegmentIndex(ways.map((w) => ({ coords: w.coords, of: w.tags })));
  const values: Tagged['values'] = Object.fromEntries(keys.map((k) => [k, {}]));
  let total = 0;
  for (const s of resample(coords)) {
    total += s.step;
    const near = index.near(s.at, MATCH_M).sort((a, b) => a.d - b.d)[0];
    if (!near) continue;
    for (const k of keys) {
      const v = near.of[k];
      if (typeof v === 'string' && v) values[k][v] = (values[k][v] ?? 0) + s.step;
    }
  }
  return { total, values };
}

// ---- words ----

/** An attribute tagged on less of the line than this is not spoken of. */
const COVERAGE = 0.25;
/** Steep grades and bad visibility are spoken of from this length whatever the coverage. */
const WARN_M = 300;
/** A value of a tag is listed from this share of the line, or WARN_M. */
const SHARE = 0.1;

const km = (m: number) => (m < 950 ? `${Math.max(100, Math.round(m / 100) * 100)} m` : `${(m / 1000).toFixed(1)} km`);
const andList = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const covered = (values: Record<string, number>, total: number) =>
  Object.values(values).reduce((a, b) => a + b, 0) >= COVERAGE * total;
/** The values long enough to name, longest first, at most `max`. */
const leading = (values: Record<string, number>, total: number, max = 2) =>
  Object.entries(values)
    .filter(([, m]) => m >= Math.min(WARN_M, SHARE * total))
    .sort((a, b) => b[1] - a[1])
    .slice(0, max);

const HIGHWAY: Record<string, string> = { path: 'path', track: 'track', steps: 'steps' };
const STEEP = new Set(['demanding_mountain_hiking', 'alpine_hiking', 'demanding_alpine_hiking', 'difficult_alpine_hiking']);
const SURFACE: Record<string, string> = {
  ground: 'ground', dirt: 'dirt', earth: 'earth', grass: 'grass', sand: 'sand', rock: 'rock', stone: 'stone',
  gravel: 'gravel', fine_gravel: 'fine gravel', pebblestone: 'pebbles', compacted: 'compacted', unpaved: 'unpaved',
  paved: 'paved', asphalt: 'asphalt', concrete: 'concrete', paving_stones: 'paving stones', wood: 'wood', mud: 'mud'
};

/** What the ways under the line say, clause by clause. */
function groundClauses(paths: Tagged, surface: Tagged | null): string[] {
  const clauses: string[] = [];
  let first = true;
  /** 'OSM' opens the sentence, 'it' carries it on. */
  const say = (words: string) => {
    clauses.push(`${first ? 'OSM' : 'it'} ${words}`);
    first = false;
  };
  const of = () => (first ? ' of it' : '');
  const { total, values } = paths;

  // A footway is a path to a walker.
  const { footway, ...highway } = values.highway ?? {};
  if (footway) highway.path = (highway.path ?? 0) + footway;
  if (covered(highway, total)) {
    const named = leading(highway, total, 3).filter(([v]) => HIGHWAY[v]);
    if (named.length) {
      const said = named.map(([v, m], i) => `${km(m)}${i === 0 ? of() : ''} as ${HIGHWAY[v]}`);
      say(`maps ${andList(said)}`);
    }
  }

  const sac = values.sac_scale ?? {};
  const known = covered(sac, total);
  const grades = Object.keys(SAC).filter((g) => {
    const m = sac[g] ?? 0;
    return (STEEP.has(g) && m >= WARN_M) || (known && m >= Math.max(WARN_M, SHARE * total));
  });
  if (grades.length) {
    const said = grades.map((g, i) => {
      const [, words, code] = /^(.*) \((SAC T\d)\)$/.exec(SAC[g])!;
      return `${km(sac[g])}${i === 0 ? of() : ''} as ${words.toLowerCase()} (${code})`;
    });
    say(`grades ${andList(said)}`);
  }

  const seen = values.trail_visibility ?? {};
  const poor = (seen.bad ?? 0) + (seen.horrible ?? 0) + (seen.no ?? 0);
  if (poor >= WARN_M) say(`marks the path as hard to see for ${km(poor)}${of()}`);
  else if (covered(seen, total)) {
    const best = leading(seen, total, 1)[0];
    if (best && ['excellent', 'good', 'intermediate'].includes(best[0])) {
      say(`rates trail visibility ${best[0]} along ${km(best[1])}${of()}`);
    }
  }

  const laid = surface?.values.surface ?? {};
  if (surface && covered(laid, surface.total)) {
    const named = leading(laid, surface.total).filter(([v]) => SURFACE[v]);
    if (named.length) say(`records the surface as ${andList(named.map(([v, m], i) => `${SURFACE[v]} for ${km(m)}${i === 0 ? of() : ''}`))}`);
  }
  return clauses;
}

const WHERE: [number, string][] = [
  [0.03, 'at the start'], [0.15, 'near the start'], [0.29, 'about a quarter of the way along'],
  [0.42, 'about a third of the way along'], [0.58, 'about halfway along'], [0.71, 'about two thirds of the way along'],
  [0.85, 'about three quarters of the way along'], [0.97, 'near the end'], [Infinity, 'at the end']
];
const CLIMBING = {
  first: 'most of the climbing is in the first half',
  second: 'most of the climbing is in the second half',
  steady: 'the climbing is spread over both halves',
  little: 'there is little climbing'
};
const water = (name: string) => (/\s(river|stream)$/i.test(name) && !/^the\s/i.test(name) ? `the ${name}` : name);

/** Two to four sentences: the shape and what it passes, the profile, water and junctions, the ground. */
export function compose(f: Facts): string {
  const subject = f.pieces ? 'The longest unbroken piece of the mapped line' : null;
  let opening: string;
  if (f.shape === 'open' && !f.start && !f.end) {
    opening = subject ? `${subject} is one way` : 'A one-way line';
  } else if (f.shape === 'open') {
    const run =
      f.start && f.end && f.start !== f.end ? `runs from ${f.start} to ${f.end}` :
      f.start ? `starts near ${f.start}` : `ends near ${f.end}`;
    opening = `${subject ?? 'The line'} ${run}`;
  } else {
    const kind = f.shape === 'loop' ? 'a loop' : 'an out-and-back';
    const from = f.start ?? f.end;
    const words = `${kind}${from ? ` from ${from}` : ''}`;
    opening = subject ? `${subject} is ${words}` : words[0].toUpperCase() + words.slice(1);
  }
  // Neighbours passed the same way share their verb.
  const groups: Passed[][] = [];
  for (const p of f.places) {
    const last = groups[groups.length - 1];
    if (last && last[0].over === p.over) last.push(p);
    else groups.push([p]);
  }
  const places = groups.map((g) => `${g[0].over ? 'going over' : 'passing near'} ${andList(g.map((p) => p.name))}`);
  const sentences = [places.length ? `${opening}, ${andList(places)}` : opening];

  if (f.profile) {
    const { climbing, highM, at } = f.profile;
    const lead =
      climbing === 'little' ? '' :
      f.shape === 'open' && f.start && f.end && f.start !== f.end ? 'Going that way, ' : 'As the line is mapped, ';
    const words = `${lead}${CLIMBING[climbing]}, and the high point, about ${Math.round(highM / 10) * 10} m, is ${WHERE.find(([to]) => at < to)![1]}`;
    sentences.push(words[0].toUpperCase() + words.slice(1));
  }

  const along: string[] = [];
  if (f.crossed.length) {
    const named = f.crossed.slice(0, 4).map((c) => `${water(c.name)}${c.intermittent ? ' (mapped as intermittent)' : ''}`);
    along.push(`crosses ${andList(f.crossed.length > 4 ? [...named, 'other streams'] : named)}`);
  }
  if (f.water.length) {
    const named = f.water.slice(0, 3);
    along.push(`passes near ${named.length > 1 ? 'water points' : 'a water point'}, ${andList(named)}`);
  }
  if (f.routes.length) {
    along.push(f.routes.length > 4 ? `meets ${f.routes.slice(0, 3).join(', ')} and ${f.routes[3]}, among others` : `meets ${andList(f.routes)}`);
  }
  if (along.length) sentences.push(along.map((c) => `it ${c}`).join('; ').replace(/^it/, 'It'));

  const ground = groundClauses(f.paths, f.surface);
  if (ground.length) sentences.push(ground.join('; '));
  return sentences.map((s) => `${s}.`).join(' ');
}

// ---- one route ----

/** Kinds that are not places a walker passes: water is said by itself, and a line's name has no one point. */
const NOT_PASSED = new Set(['water', 'river', 'stream', 'trailhead', 'park-gate', 'parking', 'food', 'toilets', 'info']);
/** Map names that sit in the middle of a line rather than at a place. */
const LINE_NAMES = new Set(['kloof', 'ridge', 'cliff']);

export function summarise(route: {
  title: string;
  lines: Line[];
  trailheads: Spot[];
  landmarks: Spot[];
  names: Spot[];
  waterways: Way[];
  others: { title: string; lines: Position[][] }[];
  paths: Way[];
  surface: Way[] | null;
}): string | null {
  const main = mainLine(route.lines);
  if (!main) return null;
  const { coords } = main;
  const names = route.names.filter((n) => !NOT_PASSED.has(n.kind) && !LINE_NAMES.has(n.kind));
  const gates = route.names.filter((n) => n.kind === 'trailhead');
  const tiers = [route.trailheads, route.landmarks.filter((l) => l.kind !== 'river'), [...gates, ...names]];
  const shape = shapeOf(coords);
  const start = endName(coords[0], tiers);
  const end = shape === 'open' ? endName(coords[coords.length - 1], tiers) : null;
  const said = [start, end].filter((x): x is string => x !== null);
  // A landmark's write-up and the map may name one place two ways: the write-up's name stands.
  const landmarks = route.landmarks.filter((l) => !NOT_PASSED.has(l.kind));
  const extra = names.filter((n) => !landmarks.some((l) => l.kind === n.kind && metres([l.lon, l.lat], [n.lon, n.lat]) < 80));
  const waterPoints = [...route.landmarks, ...route.names].filter((s) => s.kind === 'water');
  const waterNames = passed(coords, waterPoints, said).map((p) => p.name);
  return compose({
    shape, start, end,
    pieces: main.pieces,
    profile: profileOf(coords),
    places: passed(coords, [...landmarks, ...extra], [...said, ...waterNames]),
    crossed: crossings(coords, route.waterways),
    water: waterNames,
    routes: junctionsMet(coords, route.title, route.others),
    paths: taggedLengths(coords, route.paths, ['highway', 'sac_scale', 'trail_visibility']),
    surface: route.surface && taggedLengths(coords, route.surface, ['surface'])
  });
}

// ---- files ----

type Bbox = { west: number; south: number; east: number; north: number };

const overlaps = (a: Bbox, b: Bbox) => a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
const grow = (b: Bbox, by: number): Bbox => ({ west: b.west - by, south: b.south - by, east: b.east + by, north: b.north + by });
function boxOf(coords: Position[]): Bbox {
  const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
  for (const [lon, lat] of coords) {
    box.west = Math.min(box.west, lon);
    box.east = Math.max(box.east, lon);
    box.south = Math.min(box.south, lat);
    box.north = Math.max(box.north, lat);
  }
  return box;
}

/** The paths and waterways of a region's trail tiles at their deepest zoom, where the lines run. */
async function readTiles(path: string, lines: Position[][]): Promise<{ paths: Way[]; waterways: Way[] }> {
  const { PMTiles } = await import('pmtiles');
  const { VectorTile } = await import('@mapbox/vector-tile');
  const { PbfReader } = await import('pbf');
  const file = await open(path);
  const archive = new PMTiles({
    getKey: () => path,
    getBytes: async (offset: number, length: number) => {
      const buf = Buffer.alloc(length);
      await file.read(buf, 0, length, offset);
      return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) as ArrayBuffer };
    }
  });
  const z = (await archive.getHeader()).maxZoom;
  const n = 2 ** z;
  const col = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const row = (lat: number) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  };
  const tiles = new Set<string>();
  const PAD = 0.0005; // about 50 m: a way just over a tile's edge still counts
  for (const coords of lines) {
    for (const s of resample(coords, 200).map((p) => p.at).concat([coords[0], coords[coords.length - 1]])) {
      for (let x = col(s[0] - PAD); x <= col(s[0] + PAD); x++) {
        for (let y = row(s[1] + PAD); y <= row(s[1] - PAD); y++) tiles.add(`${x},${y}`);
      }
    }
  }
  const out: { paths: Way[]; waterways: Way[] } = { paths: [], waterways: [] };
  for (const key of tiles) {
    const [x, y] = key.split(',').map(Number);
    const tile = await archive.getZxy(z, x, y);
    if (!tile) continue;
    let bytes = Buffer.from(tile.data);
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes);
    const layers = new VectorTile(new PbfReader(bytes)).layers;
    for (const layer of ['paths', 'waterways'] as const) {
      for (let i = 0; i < (layers[layer]?.length ?? 0); i++) {
        const f = layers[layer].feature(i);
        const g = f.toGeoJSON(x, y, z).geometry;
        const tags = f.properties as Record<string, unknown>;
        if (g.type === 'LineString') out[layer].push({ tags, coords: g.coordinates });
        else if (g.type === 'MultiLineString') for (const c of g.coordinates) out[layer].push({ tags, coords: c });
      }
    }
  }
  await file.close();
  return out;
}

/** The highway ways of a network build's ways.geojson; null when this machine has none for the region. */
function readWays(path: string): Way[] | null {
  if (!existsSync(path)) return null;
  const { features } = JSON.parse(readFileSync(path, 'utf-8')) as {
    features: { geometry: { type: string; coordinates: Position[] }; properties: Record<string, unknown> }[];
  };
  return features
    .filter((f) => f.geometry.type === 'LineString' && f.properties.highway)
    .map((f) => ({ tags: f.properties, coords: f.geometry.coordinates }));
}

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const data = resolve(here, '../../data');
  const built = resolve(here, '../static/data');
  const args = process.argv.slice(2);
  const flag = args.indexOf('--tiles');
  // Without --tiles: the new-regions worktree beside this one holds every region's archive; a
  // checkout without it reads its own.
  const tileDirs = flag >= 0
    ? [resolve(args.splice(flag, 2)[1])]
    : [resolve(here, '../../../new-regions/app/static/tiles'), resolve(here, '../static/tiles')];
  const read = <T>(path: string, none: T): T => (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf-8')) as T) : none);
  const regions = read<{ regions: { id: string; bbox: Bbox }[] }>(resolve(here, '../../tools/tiles/regions.json'), { regions: [] })
    .regions.filter((r) => r.id !== 'cape-town');
  type Entry = { id: string; title: string; coords: { lat: number; lon: number } | null; hasLine: boolean; multiDay?: unknown };
  const index = read<Entry[]>(resolve(built, 'routes-index.json'), []);
  if (!index.length) throw new Error('No built route list: run npm run build:data first.');
  const linesOf = new Map<string, Line[]>();
  for (const l of read<{ features: Line[] }>(resolve(built, 'route-lines.geojson'), { features: [] }).features) {
    linesOf.set(l.properties.routeId, [...(linesOf.get(l.properties.routeId) ?? []), l]);
  }
  const drawn = index
    .filter((e) => e.hasLine && linesOf.has(e.id))
    .map((e) => {
      const lines = linesOf.get(e.id)!.map((l) => l.geometry.coordinates);
      return { ...e, lines, box: boxOf(lines.flat()) };
    });

  // Every region's data is read together: boxes overlap, and a route in two regions' files has to
  // say one thing in both.
  const all = { paths: [] as Way[], waterways: [] as Way[], surface: [] as Way[], names: [] as Spot[], landmarks: [] as Spot[], trailheads: [] as Spot[] };
  const withSurface: Bbox[] = [];
  for (const { id: region, bbox } of regions) {
    const archive = tileDirs.map((d) => resolve(d, `trails-${region}.pmtiles`)).find(existsSync);
    if (!archive) throw new Error(`No trails-${region}.pmtiles in ${tileDirs.join(' or ')}: pass --tiles <dir>.`);
    const tiles = await readTiles(archive, drawn.filter((r) => overlaps(r.box, bbox)).flatMap((r) => r.lines));
    const ways = readWays(`//wsl.localhost/Ubuntu/home/keega/kaapspoor-tiles/work/net-${region}/ways.geojson`);
    if (ways) withSurface.push(bbox);
    for (const w of tiles.paths) all.paths.push(w);
    for (const w of tiles.waterways) all.waterways.push(w);
    for (const w of ways ?? []) all.surface.push(w);
    for (const n of read<{ names: Spot[] }>(resolve(data, `map-names-${region}.json`), { names: [] }).names) all.names.push(n);
    for (const l of read<{ landmarks: Spot[] }>(resolve(data, `landmarks-${region}.json`), { landmarks: [] }).landmarks) all.landmarks.push(l);
    for (const t of read<{ trailheads: Spot[] }>(resolve(built, `trailheads-${region}.json`), { trailheads: [] }).trailheads) all.trailheads.push(t);
    const tagged = tiles.paths.filter((p) => p.tags.highway).length;
    console.log(`${region}: ${tagged}/${tiles.paths.length} path pieces tagged, surface ${ways ? 'read' : 'not available'}`);
  }
  const boxed = <T extends { coords: Position[] }>(ways: T[]) => ways.map((way) => ({ way, box: boxOf(way.coords) }));
  const paths = boxed(all.paths);
  const waterways = boxed(all.waterways);
  const surface = boxed(all.surface);

  const made = new Map<string, string | null>();
  const summaryOf = (e: (typeof drawn)[number]) => {
    const box = grow(e.box, 0.005); // about 500 m, past the farthest a name is looked for
    const near = (ways: { way: Way; box: Bbox }[]) => ways.filter((w) => overlaps(w.box, box)).map((w) => w.way);
    const spots = (list: Spot[]) => list.filter((s) => s.lon >= box.west && s.lon <= box.east && s.lat >= box.south && s.lat <= box.north);
    return summarise({
      title: e.title, lines: linesOf.get(e.id)!,
      trailheads: spots(all.trailheads), landmarks: spots(all.landmarks), names: spots(all.names),
      waterways: near(waterways), others: drawn.filter((r) => r.id !== e.id && overlaps(r.box, box)), paths: near(paths),
      surface: withSurface.some((b) => overlaps(e.box, b)) ? near(surface) : null
    });
  };

  for (const { id: region, bbox } of regions.filter((r) => !args.length || args.includes(r.id))) {
    const summaries: Record<string, string> = {};
    for (const e of [...drawn].sort((a, b) => a.id.localeCompare(b.id))) {
      const c = e.coords;
      if (e.multiDay || !c || c.lon < bbox.west || c.lon > bbox.east || c.lat < bbox.south || c.lat > bbox.north) continue;
      if (!made.has(e.id)) made.set(e.id, summaryOf(e));
      const text = made.get(e.id);
      if (text) summaries[e.id] = text;
    }
    const file = {
      region,
      generated: new Date().toISOString().slice(0, 10),
      comment: 'Worked out from the map data by app/scripts/route-summaries.ts (npm run summaries). Rebuild after the lines, names or tiles change; do not edit by hand.',
      basis: BASIS,
      summaries
    };
    await writeFile(resolve(data, `route-summaries-${region}.json`), JSON.stringify(file, null, 1) + '\n');
    console.log(`${region}: ${Object.keys(summaries).length} summaries`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) void main();
