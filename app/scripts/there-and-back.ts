/**
 * Lists the routes whose line may be walked there and back, with what says so: whether a mapped way
 * goes on from each end, what is named there, the words of the route's sources, and OpenStreetMap's
 * roundtrip tag. It changes nothing. A person reads the list and writes data/route-shapes.json, with
 * the reason: see docs/superpowers/specs/2026-12-25-there-and-back.md.
 *
 *   npm run build:data && npx tsx scripts/there-and-back.ts --ways <dir> [--rels <file>] [--out <file>]
 *
 * <dir> holds each region's OSM highways, as net-<region>/ways.geojson (tools/network/build-osm-routes.sh)
 * or ways-<region>.geojson; <file> is an OPL export of the hiking relations. --out writes it all as JSON.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RouteContent, RouteIndexEntry } from '../src/lib/data/types';
import { inferShape } from '../src/lib/hike/shape';
import type { Point3 } from '../src/lib/map/profile';
import { sentencesOf } from '../src/lib/map/card-shape';
import { isGeneric, resample } from './route-summaries';
import { gapM } from './way-through';

type Coords = number[][];
export interface Mapped { highway: string; name: string | null; coords: Coords }

/** A way this close to the line's end can be stepped onto from it. */
const TOUCH_M = 35;
/** A way this far off the line, within REACH_M of its end, goes somewhere the line does not. */
const OFF_M = 40;
const REACH_M = 250;
/** A name this close to an end is said for it. */
const NAMED_M = 120;

const box = (c: Coords) => [Math.min(...c.map((p) => p[0])), Math.min(...c.map((p) => p[1])), Math.max(...c.map((p) => p[0])), Math.max(...c.map((p) => p[1]))];
const points = (c: Coords) => [c[0], ...resample(c, 10).map((s) => s.at), c[c.length - 1]];
const offM = (p: number[], of: Coords) => of.reduce((m, q) => Math.min(m, gapM(p, q)), Infinity);

/** The mapped ways by which a walker could go on from an end of the line, not back along it. */
export function waysOn(line: Coords, end: 'first' | 'last', ways: Mapped[]): Mapped[] {
  const at = end === 'first' ? line[0] : line[line.length - 1];
  const own = points(line).filter((p) => gapM(p, at) < REACH_M + OFF_M);
  return ways.filter((w) => {
    const near = points(w.coords).filter((p) => gapM(p, at) < REACH_M);
    return offM(at, near) < TOUCH_M && near.some((p) => offM(p, own) > OFF_M);
  });
}

export interface Candidate {
  loop: boolean;
  pieces: string | null;
  shape: string | null;
  /** The sentences of its sources that speak of coming back. */
  says: string[];
  roundtrip: string | null;
  /** OpenStreetMap's distance tag is twice the line. */
  twice: boolean;
  /** What goes on from each end, by its highway tag; empty at a dead end. */
  first: string[];
  last: string[];
  firstName: string | null;
  lastName: string | null;
}

export const isTwice = (tag: string | undefined, lineM: number) => Math.abs((parseFloat(tag ?? '') * 1000) / lineM - 2) < 0.1;

/**
 * `dead end`: one end joins the mapped ways and at the other, a named place, nothing goes on.
 * `source`: words about coming back, to be read. `ask`: a dead end with no more to say for it.
 */
export function sortOf(c: Candidate): 'dead end' | 'source' | 'ask' | 'no' {
  if (c.loop || c.pieces === 'apart' || c.shape === 'one-way' || (c.roundtrip === 'yes' && !c.twice)) return 'no';
  const dead = !c.first.length !== !c.last.length;
  if (dead && (c.last.length ? c.firstName : c.lastName)) return 'dead end';
  if (c.says.length || c.twice || c.roundtrip === 'no') return 'source';
  return !c.first.length || !c.last.length ? 'ask' : 'no';
}

const COMING_BACK = /there[- ]and[- ]back|\bout[- ]and[- ]back|same (?:way|path|route)|\b(?:one|each|both)[- ]ways?\b|round trip|\blinear\b|retrace|\breturn\b|\band back\b/i;

const flag = (name: string) => {
  const at = process.argv.indexOf(name);
  return at < 0 ? null : process.argv[at + 1];
};

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const [data, built] = [resolve(here, '../../data'), resolve(here, '../static/data')];
  const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf-8')) as T;
  const waysDir = flag('--ways');
  if (!waysDir) throw new Error('--ways <dir> is needed: the end of a line is only a dead end if every mapped way is known.');
  const tags = new Map<number, Record<string, string>>();
  for (const l of flag('--rels') ? readFileSync(flag('--rels')!, 'utf-8').split('\n') : []) {
    const m = /^r(\d+) .* T(\S*)/.exec(l);
    if (m) tags.set(Number(m[1]), Object.fromEntries(m[2].split(',').map((t) => t.replace(/%([0-9a-f]+)%/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).split('='))));
  }
  const index = read<RouteIndexEntry[]>(resolve(built, 'routes-index.json')).filter((e) => e.hasLine && !e.multiDay);
  const lines = read<{ features: { properties: { routeId: string; role?: string }; geometry: { coordinates: Coords } }[] }>(resolve(built, 'route-lines.geojson')).features;
  const regions = read<{ regions: { id: string; bbox: { west: number; south: number; east: number; north: number } }[] }>(resolve(here, '../../tools/tiles/regions.json')).regions;
  const rows: Record<string, unknown>[] = [];
  const done = new Set<string>();
  for (const { id: region, bbox: b } of regions) {
    const file = [resolve(waysDir, `net-${region}/ways.geojson`), resolve(waysDir, `ways-${region}.geojson`)].find(existsSync);
    const mine = index.filter((e) => !done.has(e.id) && e.coords && e.coords.lon >= b.west && e.coords.lon <= b.east && e.coords.lat >= b.south && e.coords.lat <= b.north);
    if (!file) {
      console.warn(`${region}: no ways.geojson, so its ${mine.length} routes are not read`);
      continue;
    }
    const ways = read<{ features: { geometry: { type: string; coordinates: Coords }; properties: Record<string, string> }[] }>(file).features
      .filter((f) => f.geometry.type === 'LineString' && f.properties.highway)
      .map((f) => ({ highway: f.properties.highway, name: f.properties.name ?? null, coords: f.geometry.coordinates, box: box(f.geometry.coordinates) }));
    const spots = [
      ...read<{ landmarks: { name: string; lon: number; lat: number }[] }>(resolve(data, `landmarks-${region}.json`)).landmarks,
      ...read<{ names: { name: string; kind: string; lon: number; lat: number }[] }>(resolve(data, `map-names-${region}.json`)).names.filter((n) => !['parking', 'river', 'stream'].includes(n.kind))
    ];
    for (const e of mine) {
      done.add(e.id);
      const page = read<RouteContent>(resolve(built, `routes/${e.id}.json`));
      const own = lines.filter((l) => l.properties.routeId === e.id);
      const main = own.find((l) => l.properties.role === 'main') ?? own[0];
      // A guide route's plan is its approach, main and exit; the first of each is the one the card counts.
      const part = (role: string) => own.find((l) => l.properties.role === role)?.geometry.coordinates ?? [];
      const line = [...part('approach'), ...main.geometry.coordinates, ...part('exit')];
      const near = (p: number[]) => ways.filter((w) => p[0] > w.box[0] - 0.003 && p[0] < w.box[2] + 0.003 && p[1] > w.box[1] - 0.003 && p[1] < w.box[3] + 0.003);
      const nameAt = (p: number[]) => spots.map((s) => ({ name: s.name, m: gapM(p, [s.lon, s.lat]) })).filter((s) => s.m < NAMED_M && !(isGeneric(s.name) && !/falls?|cave|hut|peak|summit|view|pool/i.test(s.name))).sort((x, y) => x.m - y.m)[0]?.name ?? null;
      const text = [page.summary, ...(page.trail?.notes ?? []).map((n) => n.text), ...(page.trail?.legs ?? []).map((l) => l.note), page.description, ...Object.values(page.sections)].filter((t): t is string => !!t);
      const on = (end: 'first' | 'last') => [...new Set(waysOn(line, end, near(end === 'first' ? line[0] : line[line.length - 1])).map((w) => (w.name ? `${w.highway} ${w.name}` : w.highway)))];
      const rel = page.trail?.osmRelation ? tags.get(page.trail.osmRelation) : undefined;
      const c: Candidate = {
        loop: inferShape(line as Point3[]) === 'loop', pieces: page.lineStats?.pieces ?? null, shape: e.shape ?? null,
        says: [...new Set(text.flatMap((t) => t.split(/\n+/)).flatMap(sentencesOf).filter((s) => COMING_BACK.test(s)))],
        roundtrip: rel?.roundtrip ?? null, twice: isTwice(rel?.distance, page.lineStats?.distanceM ?? NaN), first: on('first'), last: on('last'),
        firstName: nameAt(line[0]), lastName: nameAt(line[line.length - 1])
      };
      rows.push({ region, id: e.id, title: e.title, source: e.source, lineM: page.lineStats?.distanceM, sort: sortOf(c), tag: rel?.distance ?? null, time: e.time, ...c });
    }
  }
  const out = flag('--out');
  if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
  for (const sort of ['dead end', 'source', 'ask'] as const) {
    const some = rows.filter((r) => r.sort === sort);
    console.log(`\n== ${sort}: ${some.length}`);
    for (const r of some) {
      console.log(`${r.region} | ${r.id} | ${r.title} | ${r.lineM} m${r.pieces ? ` ${r.pieces}` : ''} | from ${r.firstName ?? '-'} [${r.first}] to ${r.lastName ?? '-'} [${r.last}] | roundtrip ${r.roundtrip ?? '-'} ${r.tag ?? ''} | ${(r.says as string[]).join(' // ')}`);
    }
  }
  console.log(`\n${rows.length} routes read, ${rows.filter((r) => r.sort === 'no').length} no`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
