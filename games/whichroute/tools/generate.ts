/**
 * Makes the rounds: reads the app's own list of routes and their lines, finds every fair set of four,
 * and writes src/content/questions.json and public/lines/<region>.json.
 *
 *   (cd ../../app && npm ci && npm run build:data)   the app's list, from data/
 *   npm run rounds
 *
 * Seeded: the same data gives the same rounds. The joining of a route's pieces, its distance, its
 * climb and its profile are the app's own code, imported, so the figures cannot drift apart.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { assemble, planSegments, planStats, resolvePlan } from '../../../app/src/lib/data/plan';
import { wholeWalk } from '../../../app/src/lib/data/whole-walk';
import { cumulativeDistanceM, isPoint3, profilePoints, type Point3 } from '../../../app/src/lib/map/profile';
import {
  apart, CHOICES, closeness, heightRange, lengthOf, levelOf, LIMITS, overlap, pack, plane, QUESTIONS, retraced, scaleOf, unfair, unpack, type P
} from '../src/engine/rules';
import type { Content, Question, RegionLines, RouteInfo } from '../src/content/types';

const root = new URL('../../../', import.meta.url), here = new URL('../', import.meta.url);
const json = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
if (!existsSync(new URL('app/static/data/routes-index.json', root))) {
  console.error('The app\'s route list is not built. Run: cd ../../app && npm ci && npm run build:data');
  process.exit(1);
}

const DAYS = 60;
/** An answer is not asked for again in the daily round for this many days. */
const REST = 28;
const LENGTH_M: [number, number] = [1500, 25000];
/** Height between the lowest and highest point: a flatter profile has nothing to read. */
const RELIEF_M = 80;
const PRACTICE_MIN = 6, PRACTICE_MAX = 40;

let seed = 20261230;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffled = <T>(list: T[]) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** A short name for a set that stays the same as long as the set does, so a phone's progress survives a remake. */
const mark = (text: string) => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };

// ---- the routes ------------------------------------------------------------------------------
interface Route extends RouteInfo { region: string; line: P[]; packed: number[] }
const regions = json('tools/tiles/regions.json').regions as { id: string; label: string; bbox: { west: number; south: number; east: number; north: number } }[];
const index = json('app/static/data/routes-index.json') as any[];
const drawn = json('app/static/data/route-lines.geojson');
const left: Record<string, number> = {};
const drop = (why: string) => { left[why] = (left[why] ?? 0) + 1; return null; };

/** Keeps the points that matter to the line (6 m) or to the profile (2 m), and drops the rest. */
function simplify(line: P[]): P[] {
  const to = plane(line[0][1]), xy = line.map(to), keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let worst = 1, at = -1;
    for (let k = i + 1; k < j; k++) {
      const dx = xy[j][0] - xy[i][0], dy = xy[j][1] - xy[i][1], l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((xy[k][0] - xy[i][0]) * dx + (xy[k][1] - xy[i][1]) * dy) / l2)) : 0;
      const off = Math.hypot(xy[k][0] - xy[i][0] - t * dx, xy[k][1] - xy[i][1] - t * dy) / 6;
      const f = (line[k][2] - line[i][2]) / (line[j][2] - line[i][2] || 1);
      const high = Math.abs(line[k][3] - line[i][3] - f * (line[j][3] - line[i][3])) / 2;
      if (Math.max(off, high) > worst) { worst = Math.max(off, high); at = k; }
    }
    if (at > 0) { keep[at] = 1; stack.push([i, at], [at, j]); }
  }
  return line.filter((_, i) => keep[i]);
}

function make(info: RouteInfo, coords: Point3[], within?: string): Route | null {
  if (coords.length < 2 || coords.some((c) => c.length !== 3)) return drop('a point with no height');
  const along = cumulativeDistanceM(coords), profile = profilePoints(coords);
  for (let i = 1; i < along.length; i++) if (along[i] - along[i - 1] > 400) return drop('a gap in the line');
  const full: P[] = [];
  coords.forEach((c, i) => { if (!i || along[i] - along[i - 1] > 0.01) full.push([c[0], c[1], along[i], profile[i].elevationM]); });
  const [lo, hi] = heightRange(full), m = lengthOf(full);
  if (m < LENGTH_M[0]) return drop('shorter than 1.5 km');
  if (m > LENGTH_M[1]) return drop('longer than 25 km');
  if (hi - lo < RELIEF_M) return drop('too flat');
  if (retraced(full) > 0.25) return drop('goes back over itself');
  // The map of one region covers the whole line, or there is no ground to read it against.
  const region = regions.filter((r) => !within || r.id === within)
    .find((r) => coords.every((c) => c[0] > r.bbox.west && c[0] < r.bbox.east && c[1] > r.bbox.south && c[1] < r.bbox.north));
  if (!region) return drop('leaves its region\'s map');
  const packed = pack(simplify(full));
  return { ...info, region: region.id, line: unpack(packed), packed };
}

const all: Route[] = [];
for (const e of index) {
  if (!e.hasLine || e.multiDay) continue;
  if (e.basis === 'approximate') { drop('an approximate line'); continue; }
  const content = json(`app/static/data/routes/${e.id}.json`);
  if (e.pieces || content.lineStats.pieces) { drop('drawn in pieces'); continue; }
  const coords = assemble(resolvePlan(planSegments(drawn, e.id, content.segments)).chosen);
  const stats = planStats(coords), said = content.lineStats;
  if (Math.round(stats.distanceM) !== said.distanceM || Math.round(stats.ascentM ?? -1) !== (said.ascentM ?? -1)) throw new Error(`${e.id}: ${JSON.stringify(stats)} is not the app's ${JSON.stringify(said)}`);
  const whole = wholeWalk(said, e.shape);
  const r = make({
    id: e.id, title: e.title, page: e.id, m: whole.distanceM, up: whole.ascentM ?? 0, down: whole.descentM ?? 0,
    ...(e.shape === 'out-and-back' ? { back: true as const } : {}), ...(e.source === 'mountain-meanders' ? { mm: content.sourceUrl } : {})
  }, coords);
  if (r) all.push(r);
}
// The days of longer hikes are walks of their own. The link opens the hike.
for (const file of readdirSync(new URL('data/', root)).filter((f) => /^multi-day-.*\.geojson$/.test(f)).sort()) {
  const region = file.slice('multi-day-'.length, -'.geojson'.length);
  for (const f of json(`data/${file}`).features) {
    const p = f.properties, hike = index.find((e) => e.multiDay?.hike === p.hike);
    if (!hike) throw new Error(`${p.hike} is not in the app's list`);
    if (p.gaps?.length) { drop('a gap in the line'); continue; }
    if (p.basis === 'approximate' || p.parts.some((x: any) => x.basis === 'approximate')) { drop('an approximate line'); continue; }
    const r = make({ id: `${hike.id}~${p.day}`, title: `${hike.title}, day ${p.day}`, page: hike.id, m: p.distanceM, up: p.ascentM, down: p.descentM }, f.geometry.coordinates.filter(isPoint3), region);
    if (r) all.push(r);
  }
}
if (process.argv.includes('--list')) for (const r of all) console.log(r.region, r.id, r.title, r.m, r.up);
console.log(`${all.length} lines to choose from. Left out:`, left);

// ---- the sets --------------------------------------------------------------------------------
type Found = Question & { close: number; names: string };
const found: Found[] = [];
const letters = Array(CHOICES).fill(0);
for (const { id: region } of regions) {
  const here = all.filter((r) => r.region === region), n = here.length;
  const to = here.length ? plane(here[0].line[0][1]) : null;
  const starts = here.map((r) => to!(r.line[0]));
  // Pairs that can never sit in one question, found once.
  const ok: boolean[][] = here.map(() => Array(n).fill(false)), far: number[][] = here.map(() => Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = here[i], b = here[j];
    if (Math.hypot(starts[i][0] - starts[j][0], starts[i][1] - starts[j][1]) < 200 || a.title === b.title || a.page === b.page) continue;
    if (scaleOf([a.line, b.line]) > LIMITS.scale || overlap(a.line, b.line) > LIMITS.overlap) continue;
    ok[i][j] = ok[j][i] = true;
    far[i][j] = far[j][i] = apart(a.line, b.line);
  }
  for (let i = 0; i < n; i++) {
    const near = here.map((_, j) => j).filter((j) => ok[i][j] && far[i][j] >= LIMITS.apart).sort((a, b) => far[i][a] - far[i][b]);
    if (near.length < CHOICES - 1) continue;
    // For each level, the fair set seen closest together on the map, and another with other rivals.
    const best = new Map<string, { set: number[]; scale: number; close: number }>();
    for (let t = 0; t < 900; t++) {
      // Half the tries draw from the nearest rivals, or the hard sets are never met.
      const from = t % 2 ? near : near.slice(0, Math.max(6, Math.ceil(near.length / 4)));
      const set = shuffled(from).slice(0, 3);
      if (set.length < 3 || !ok[set[0]][set[1]] || !ok[set[0]][set[2]] || !ok[set[1]][set[2]]) continue;
      const lines = [i, ...set].map((k) => here[k].line), close = closeness(lines, 0), level = levelOf(close), scale = scaleOf(lines);
      const slot = `${level}/${Math.min(...set) % 2}`, had = best.get(slot);
      if ((had && had.scale <= scale) || unfair(lines, 0, () => 0).length) continue; // overlaps: `ok`, above
      best.set(slot, { set, scale, close });
    }
    for (const { set, close } of best.values()) {
      const level = levelOf(close);
      // The others run west to east by where they start; the answer takes the letter used least so far.
      const four = [...set].sort((a, b) => here[a].line[0][0] - here[b].line[0][0]);
      const slot = letters.indexOf(Math.min(...letters));
      letters[slot]++;
      four.splice(slot, 0, i);
      const q = four.map((k) => here[k].id);
      found.push({ id: `${region}-${mark(`${q.join()} ${four.indexOf(i)}`)}`, region, routes: q, answer: four.indexOf(i), level, close, names: [...q].sort().join() });
    }
  }
}
const count = (list: Question[], of: (q: Question) => string | number) => { const c: Record<string, number> = {}; for (const q of list) c[of(q)] = (c[of(q)] ?? 0) + 1; return c; };
console.log(`${found.length} fair sets, by level`, count(found, (q) => q.level), new Set(found.map((q) => q.routes[q.answer])).size, 'answers');

// ---- the days --------------------------------------------------------------------------------
const answerOf = (q: Question) => q.routes[q.answer];
const used = new Set<string>(), last = new Map<string, number>(), asked = new Map<string, number>(), fromRegion = new Map<string, number>();
const daily: string[][] = [];
const size = count(found, (q) => q.region);
for (let day = 0; day < DAYS; day++) {
  const round: Found[] = [];
  for (let level = 1; level <= QUESTIONS; level++) {
    const can = shuffled(found.filter((q) => q.level === level && !used.has(q.id)
      && day - (last.get(answerOf(q)) ?? -REST) >= REST
      && round.filter((r) => r.region === q.region).length < 2
      && !round.some((r) => r.routes.some((id) => q.routes.includes(id)))));
    if (!can.length) throw new Error(`Day ${day + 1}: no level ${level} question left`);
    // Fresh answers first, then the regions asked about least for their size.
    const cost = (q: Found) => (asked.get(answerOf(q)) ?? 0) * 10 + (fromRegion.get(q.region) ?? 0) / Math.sqrt(size[q.region]) + round.filter((r) => r.region === q.region).length * 3;
    const q = can.sort((a, b) => cost(a) - cost(b))[0];
    round.push(q); used.add(q.id);
    last.set(answerOf(q), day); asked.set(answerOf(q), (asked.get(answerOf(q)) ?? 0) + 1); fromRegion.set(q.region, (fromRegion.get(q.region) ?? 0) + 1);
  }
  daily.push(round.map((q) => q.id));
}

// ---- practice --------------------------------------------------------------------------------
const practice: Record<string, string[]> = {};
for (const { id } of regions) {
  // Only sets the daily rounds do not use, so practising never gives a day away. An answer comes at
  // most twice, at different levels and against other rivals.
  const got = new Set<string>(), list: Found[] = [];
  for (const q of shuffled(found.filter((f) => f.region === id && !used.has(f.id)))) {
    const same = list.filter((f) => answerOf(f) === answerOf(q));
    if (same.length > 1 || same.some((f) => f.level === q.level)) continue;
    if (got.has(q.names)) continue;
    got.add(q.names); list.push(q);
  }
  if (list.length >= PRACTICE_MIN) practice[id] = list.slice(0, PRACTICE_MAX).sort((a, b) => b.close - a.close).map((q) => q.id);
}

// ---- writing ---------------------------------------------------------------------------------
const kept = new Set([...daily.flat(), ...Object.values(practice).flat()]);
const questions = found.filter((q) => kept.has(q.id));
const byId = new Map(all.map((r) => [r.id, r]));
for (const q of questions) {
  const why = unfair(q.routes.map((id) => byId.get(id)!.line), q.answer);
  if (why.length) throw new Error(`${q.id}: ${why.join(', ')}`);
}
const inUse = new Set(questions.map((q) => q.region));
const content: Content = {
  regions: regions.filter((r) => inUse.has(r.id)).map(({ id, label }) => ({ id, label })),
  questions: questions.map(({ id, region, routes, answer, level }) => ({ id, region, routes, answer, level })),
  daily, practice
};
mkdirSync(new URL('src/content/', here), { recursive: true });
writeFileSync(new URL('src/content/questions.json', here), JSON.stringify(content, null, 0).replace(/(\{"id"|\["|"practice")/g, '\n$1') + '\n');
rmSync(new URL('public/lines/', here), { recursive: true, force: true });
mkdirSync(new URL('public/lines/', here), { recursive: true });
for (const { id } of content.regions) {
  const want = new Set(questions.filter((q) => q.region === id).flatMap((q) => q.routes)), out: RegionLines = {};
  for (const { region: _, packed, ...info } of all.filter((r) => want.has(r.id))) out[info.id] = { ...info, line: packed };
  writeFileSync(new URL(`public/lines/${id}.json`, here), '{\n' + Object.entries(out).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n') + '\n}\n');
}
console.log(`${questions.length} questions kept. Daily by region`, count(questions.filter((q) => used.has(q.id)), (q) => q.region), 'by answer letter', count(questions, (q) => 'ABCD'[q.answer]), 'practice', Object.fromEntries(Object.entries(practice).map(([k, v]) => [k, v.length])));
