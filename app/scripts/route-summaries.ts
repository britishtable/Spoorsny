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
import { cumulativeDistanceM, groundHeights, totalAscentM, totalDescentM, type Point3 } from '../src/lib/map/profile';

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
/** 'down': mostly downhill as drawn; 'gentle': neither way climbs much, though one drops more than a little. */
export interface Profile { climbing: 'first' | 'second' | 'steady' | 'little' | 'gentle' | 'down'; highM: number; at: number }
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

/** The nearest named spot to an end, taken from the first tier that has one close enough. */
export function endSpot(point: Position, tiers: Spot[][]): Spot | null {
  for (const tier of tiers) {
    const near = tier
      .map((spot) => ({ spot, d: metres(point, [spot.lon, spot.lat]) }))
      .filter((s) => s.d <= END_M)
      .sort((a, b) => a.d - b.d)[0];
    if (near) return near.spot;
  }
  return null;
}

export const endName = (point: Position, tiers: Spot[][]): string | null => endSpot(point, tiers)?.name ?? null;

/** A line that climbs, or drops, less than this has little of it. */
const LITTLE_M = 60;

export function profileOf(coords: Position[]): Profile | null {
  const points = coords as Point3[];
  if (lengthM(coords) === 0 || !points.every((p) => p.length === 3)) return null;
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
  const up = totalAscentM(points)!;
  const down = totalDescentM(points)!;
  const climbing =
    up < LITTLE_M && down < LITTLE_M ? 'little' :
    down >= LITTLE_M && down >= 2 * up ? 'down' :
    up < LITTLE_M ? 'gentle' :
    first >= 0.65 * climb ? 'first' : second >= 0.65 * climb ? 'second' : 'steady';
  return { climbing, highM: ground[top][2]!, at: total ? along[top] / total : 0 };
}

/** Which kinds are said first when a line passes more places than can be listed. */
const PLACE_RANK = ['peak', 'saddle', 'pass', 'waterfall', 'hut', 'cave', 'viewpoint', 'shelter', 'camp', 'history'];
/** A summit is gone over only when the line is on it. */
const SUMMITS = new Set(['peak', 'saddle', 'rock']);
const PEAK_M = 50;
const PLACE_M = 150;
const MAX_PLACES = 5;
const bare = (name: string) => name.trim().toLowerCase().replace(/-/g, ' ').replace(/^the\s+/, '');
const GENERIC = /^(view ?point|look ?out|bench|ruins?|parking( area| lot)?|car ?park|shelter|toilets?|cave|hut|water ?falls?|falls|camp( ?site)?|picnic( site| spot| area)?|peak|summit|saddle|pass|nek|trail ?head|spring|water( point)?|gate|entrance|office|reception|kraal|shed|dam|pool)s?$/;
/** A name that only says what kind of thing is there names no place. */
export const isGeneric = (name: string) => GENERIC.test(bare(name));
/** One name, or one holding the other whole: 'River Mouth Lookout' and 'Salt River Mouth Lookout'. */
const similar = (a: string, b: string) => {
  const one = (n: string) => ` ${bare(n).replace(/\b(view ?point|look ?out)\b/g, 'viewpoint')} `;
  const [x, y] = [one(a), one(b)];
  return x.includes(y) || y.includes(x);
};
/** A whole reserve or park is not a place the line passes. */
const AREA_NAME = /(reserve|national park|wilderness area| park)$/i;
/** What sits this close to a named end is that end again. */
const AT_END_M = 100;

/**
 * The places the line goes over or passes near, in walking order. Left out: names already `said`
 * or near-repeats of them, and whatever sits by one of the named ends (`ends`).
 */
export function passed(coords: Position[], spots: Spot[], said: string[] = [], ends: Position[] = []): Passed[] {
  const samples = resample(coords);
  const index = new SegmentIndex([{ coords, of: 0 }]);
  const taken = [...said];
  const found: { name: string; over: boolean; along: number; rank: number }[] = [];
  for (const s of spots) {
    if (AREA_NAME.test(s.name.trim()) || taken.some((t) => similar(t, s.name))) continue;
    const at = [s.lon, s.lat];
    if (ends.some((end) => metres(end, at) <= AT_END_M)) continue;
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
    taken.push(s.name);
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
  const seen: string[] = [];
  for (const s of resample(coords)) {
    for (const { of } of index.near(s.at, MATCH_M).sort((a, b) => a.d - b.d)) {
      if (bare(of) !== bare(title) && !seen.some((had) => similar(had, of))) seen.push(of);
    }
  }
  return seen;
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

/** A summary is no longer than this: the card it stands on is read at a glance. */
export const CAP = 280;
const MAX_SENTENCES = 4;
/** An attribute tagged on less of the line than this is not spoken of. */
const COVERAGE = 0.25;
/** Steep grades and bad visibility are spoken of from this length whatever the coverage. */
const WARN_M = 300;
/** A value of a tag is said from this share of the line, or WARN_M. */
const SHARE = 0.1;
/** From this share the value is the line's, and its length would only repeat the distance. */
const MOSTLY = 0.9;

const km = (m: number) => (m < 950 ? `${Math.max(100, Math.round(m / 100) * 100)} m` : `${(m / 1000).toFixed(1)} km`);
const andList = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
const covered = (values: Record<string, number>, total: number) =>
  Object.values(values).reduce((a, b) => a + b, 0) >= COVERAGE * total;

/** Steep from SAC T3, hardest first. */
const STEEP = ['difficult_alpine_hiking', 'demanding_alpine_hiking', 'alpine_hiking', 'demanding_mountain_hiking'];
/** Ground a walker would not expect of a path, by the words for it. */
const ROUGH: Record<string, string> = { sand: 'sand', rock: 'rock', gravel: 'gravel', fine_gravel: 'fine gravel', pebblestone: 'pebbles', mud: 'mud' };
const UNUSUAL_WAY = ['track', 'steps'];

/** The steepest grade and the worst visibility, where either is long enough: always said. */
function warning({ total, values }: Tagged): string | null {
  const sac = values.sac_scale ?? {};
  const grade = STEEP.find((g) => (sac[g] ?? 0) >= WARN_M);
  const seen = values.trail_visibility ?? {};
  const poor = (seen.bad ?? 0) + (seen.horrible ?? 0) + (seen.no ?? 0);
  let steep = '';
  if (grade) {
    const [, words, code] = /^(.*) \((SAC T\d)\)$/.exec(SAC[grade])!;
    const length = sac[grade] >= MOSTLY * total ? 'it mostly' : `${km(sac[grade])} of it`;
    steep = `grades ${length} as ${words.toLowerCase()} (${code})`;
  }
  if (poor < WARN_M) return steep ? `OSM ${steep}` : null;
  return steep ? `OSM ${steep} and marks ${km(poor)} as hard to see` : `OSM marks the path as hard to see for ${km(poor)}`;
}

/** The longest of the values worth a word, with its length. */
function notable(values: Record<string, number>, total: number, wanted: (v: string) => boolean): [string, number] | null {
  if (!covered(values, total)) return null;
  return Object.entries(values)
    .filter(([v, m]) => wanted(v) && m >= Math.min(WARN_M, SHARE * total))
    .sort((a, b) => b[1] - a[1])[0] ?? null;
}

/** Without a warning: a track or steps, else unusual ground. A path on plain ground says nothing. */
function underfoot(paths: Tagged, surface: Tagged | null, say: { highway: boolean; surface: boolean }): string | null {
  const way = say.highway ? notable(paths.values.highway ?? {}, paths.total, (v) => UNUSUAL_WAY.includes(v)) : null;
  if (way) {
    const [v, m] = way;
    return m >= MOSTLY * paths.total ? `OSM maps it mostly as ${v}` : `OSM maps ${km(m)} of it as ${v}`;
  }
  const laid = say.surface && surface ? notable(surface.values.surface ?? {}, surface.total, (v) => v in ROUGH) : null;
  if (!laid) return null;
  const [v, m] = laid;
  return m >= MOSTLY * surface!.total ? `OSM records the surface as mostly ${ROUGH[v]}` : `OSM records the surface as ${ROUGH[v]} for ${km(m)}`;
}

const WHERE: [number, string][] = [
  [0.03, 'at the start'], [0.15, 'near the start'], [0.29, 'about a quarter of the way along'],
  [0.42, 'about a third of the way along'], [0.58, 'about halfway along'], [0.71, 'about two thirds of the way along'],
  [0.85, 'about three quarters of the way along'], [0.97, 'near the end'], [Infinity, 'at the end']
];
const CLIMBING: Record<Profile['climbing'], string> = {
  first: 'most of the climbing is in the first half',
  second: 'most of the climbing is in the second half',
  steady: 'the climbing is spread over both halves',
  little: 'there is little climbing',
  gentle: 'the line climbs and drops only gently',
  down: 'the line is mostly downhill'
};
const water = (name: string) => (/\s(river|stream)$/i.test(name) && !/^the\s/i.test(name) ? `the ${name}` : name);
const capital = (words: string) => words[0].toUpperCase() + words.slice(1);

/** What the line's heights say; a line whose direction the reader has not been told gets no 'first half'. */
function profileSentence(f: Facts, placed: boolean): string | null {
  if (!f.profile) return null;
  const { climbing, highM, at } = f.profile;
  const high = `about ${Math.round(highM / 10) * 10} m`;
  const fromTo = f.shape === 'open' && !!f.start && !!f.end && f.start !== f.end;
  if (f.shape === 'open' && !f.start) {
    const point = at < 0.03 || at >= 0.97 ? `the high point, ${high}, is at one end` : `the high point is ${high}`;
    return capital(climbing === 'little' || climbing === 'gentle' ? `${CLIMBING[climbing]}, and ${point}` : point);
  }
  if (f.shape !== 'open') {
    // Walked either way round, so no first or second half, and only the start and halfway are places.
    const where = at < 0.03 || at >= 0.97 ? 'at the start' : at >= 0.42 && at < 0.58 ? 'about halfway round' : null;
    const point = placed && where ? `the high point, ${high}, is ${where}` : `the high point is ${high}`;
    return capital(climbing === 'first' || climbing === 'second' || climbing === 'down' ? point : `${CLIMBING[climbing]}, and ${point}`);
  }
  let words = CLIMBING[climbing];
  if (fromTo && climbing !== 'little' && climbing !== 'gentle') words = `Going that way, ${words.replace(/^the line/, 'it')}`;
  const point = placed ? `the high point, ${high}, is ${WHERE.find(([to]) => at < to)![1]}` : `the high point is ${high}`;
  return capital(`${words}, and ${point}`);
}

/** How much of the optional detail is said. */
interface Detail { places: number; junctions: number; crossed: number; water: boolean; highway: boolean; surface: boolean; where: boolean }

/** Given up one step at a time until the summary fits, least useful first. */
const TRIMS: Partial<Detail>[] = [
  { surface: false }, { highway: false }, { junctions: 2 }, { places: 3 }, { water: false },
  { junctions: 0 }, { crossed: 1 }, { places: 2 }, { crossed: 0 }, { places: 1 }, { places: 0 }, { where: false }
];

/** The shape and what the line passes; null when there is nothing to name. */
function openingSentence(f: Facts, max: number): string | null {
  // Summits first when not all can be said, then as they come; said in walking order.
  const kept = new Set([...f.places].sort((a, b) => Number(b.over) - Number(a.over)).slice(0, max));
  // Neighbours passed the same way share their verb.
  const groups: Passed[][] = [];
  for (const p of f.places.filter((p) => kept.has(p))) {
    const last = groups[groups.length - 1];
    if (last && last[0].over === p.over) last.push(p);
    else groups.push([p]);
  }
  const places = (over: string, near: string) =>
    groups.map((g) => `${g[0].over ? over : near} ${andList(g.map((p) => p.name))}`).join(', then ');
  const line = f.pieces ? 'The main line' : 'The line';
  let start: string;
  if (f.shape === 'open') {
    const run =
      f.start && f.end && f.start !== f.end ? `runs from ${f.start} to ${f.end}` :
      f.start ? `starts near ${f.start}` :
      f.end ? `ends near ${f.end}` : null;
    if (!run) return groups.length ? `${line} ${places('goes over', 'passes near')}` : null;
    // With only the far end named, the places go first: after it they read as lying beyond it.
    if (!f.start && f.end && groups.length) {
      const said = places('goes over', 'passes near');
      return `${line} ${said}${said.includes(' and ') ? ',' : ''} and ends near ${f.end}`;
    }
    start = `${line} ${run}`;
  } else {
    const from = f.start ?? f.end;
    const words = `${f.shape === 'loop' ? 'a loop' : 'an out-and-back'}${from ? ` from ${from}` : ''}`;
    start = f.pieces ? `${line} is ${words}` : capital(words);
  }
  return groups.length ? `${start}, ${places('going over', 'passing near')}` : start;
}

function sentencesFor(f: Facts, d: Detail): string[] {
  const head = [openingSentence(f, d.places), profileSentence(f, d.where)].filter((s): s is string => s !== null);
  const some = (names: string[], max: number, more: string) => andList(names.length > max ? [...names.slice(0, max), more] : names);
  const crossed = f.crossed.length && d.crossed
    ? `It crosses ${some(f.crossed.map((c) => `${water(c.name)}${c.intermittent ? ' (mapped as intermittent)' : ''}`), d.crossed, 'other streams')}`
    : null;
  const meets = f.routes.length && d.junctions
    ? f.routes.length > d.junctions
      ? `It meets ${d.junctions > 2 ? `${f.routes.slice(0, d.junctions - 1).join(', ')} and ${f.routes[d.junctions - 1]}` : f.routes.slice(0, d.junctions).join(' and ')}, among others`
      : `It meets ${andList(f.routes)}`
    : null;
  const points = f.water.slice(0, 2);
  const wet = points.length && d.water
    ? `It passes near ${points.length > 1 ? 'water points' : 'a water point'}, ${andList(points)}`
    : null;
  const warned = warning(f.paths);
  const ground = warned ?? underfoot(f.paths, f.surface, d);
  // Four sentences at most: a warning has its place first, then water and junctions, then plain ground.
  const wanted = [warned, crossed, meets, wet, warned ? null : ground].filter((s): s is string => s !== null);
  const room = new Set(wanted.slice(0, MAX_SENTENCES - head.length));
  const rest = [crossed, meets, wet, ground].filter((s): s is string => s !== null && room.has(s));
  const out = [...head, ...rest];
  // With no end to name and nothing passed, the shape is still worth a line beside a lone sentence.
  if (f.shape === 'open' && !f.start && !f.end && openingSentence(f, d.places) === null && out.length < 2) {
    out.unshift('The line is not a loop');
  }
  // 'The line ... The line ...' reads stiffly: the second is 'it'.
  return out.map((s, i) => (i && /^The (main )?line /.test(out[i - 1]) ? s.replace(/^The line /, 'It ') : s));
}

/** Two to four short sentences: the shape and what it passes, the profile, water and junctions, the ground. */
export function compose(f: Facts): string {
  let detail: Detail = { places: 5, junctions: 4, crossed: 3, water: true, highway: true, surface: true, where: true };
  const write = () => sentencesFor(f, detail).map((s) => `${s}.`).join(' ');
  let text = write();
  for (const trim of TRIMS) {
    if (text.length <= CAP) break;
    detail = { ...detail, ...trim };
    text = write();
  }
  return text;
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
  const named = (spots: Spot[]) => spots.filter((s) => !isGeneric(s.name));
  const [ownLandmarks, mapNames] = [named(route.landmarks), named(route.names)];
  const names = mapNames.filter((n) => !NOT_PASSED.has(n.kind) && !LINE_NAMES.has(n.kind));
  const gates = mapNames.filter((n) => n.kind === 'trailhead');
  const tiers = [named(route.trailheads), ownLandmarks.filter((l) => l.kind !== 'river'), [...gates, ...names]];
  const shape = shapeOf(coords);
  const from = endSpot(coords[0], tiers);
  const to = shape === 'open' ? endSpot(coords[coords.length - 1], tiers) : null;
  const ends = [from, to].filter((x): x is Spot => x !== null);
  const [start, end] = [from?.name ?? null, to?.name ?? null];
  const said = ends.map((e) => e.name);
  const at = ends.map((e) => [e.lon, e.lat]);
  // A landmark's write-up and the map may name one place two ways: the write-up's name stands.
  const landmarks = ownLandmarks.filter((l) => !NOT_PASSED.has(l.kind));
  const extra = names.filter((n) => !landmarks.some((l) => l.kind === n.kind && metres([l.lon, l.lat], [n.lon, n.lat]) < 80));
  const waterPoints = [...ownLandmarks, ...mapNames].filter((s) => s.kind === 'water');
  const waterNames = passed(coords, waterPoints, said).map((p) => p.name);
  const crossed = crossings(coords, route.waterways);
  // A kloof or stream the line crosses is said there, not as a place passed too.
  const wet = new Set(crossed.map((c) => bare(c.name)));
  const places = [...landmarks, ...extra].filter((s) => !wet.has(bare(s.name)));
  return compose({
    shape, start, end,
    pieces: main.pieces,
    profile: profileOf(coords),
    places: passed(coords, places, [...said, ...waterNames], at),
    crossed,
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
    const path = resolve(data, `route-summaries-${region}.json`);
    // The date is of the text: unchanged text keeps it, so a rerun rewrites nothing.
    const old = read<{ generated?: string; summaries?: Record<string, string> }>(path, {});
    const same = JSON.stringify(old.summaries) === JSON.stringify(summaries);
    const file = {
      region,
      generated: (same && old.generated) || new Date().toISOString().slice(0, 10),
      comment: 'Worked out from the map data by app/scripts/route-summaries.ts (npm run summaries). Rebuild after the lines, names or tiles change; do not edit by hand.',
      basis: BASIS,
      summaries
    };
    await writeFile(path, JSON.stringify(file, null, 1) + '\n');
    console.log(`${region}: ${Object.keys(summaries).length} summaries`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) void main();
