/**
 * Makes the holes: finds them on each region's ground, has the course setter play them, and
 * writes what the game ships.
 *
 *   src/content/holes.json      every hole, the courses and the daily pool
 *   public/holes/<id>.png       the ground around one hole: height in red and green, ground in blue
 *
 * A hole runs to a named place (a peak, a hut, a cave) from a named start where there is one,
 * so every hole is somewhere real. Everything is seeded: the same grids give the same holes.
 *
 *   npm run grid     (once, or when the map archives change)
 *   npm run holes
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import {
  makeGrid, fastest, play, solve, heightAt, blockedAt, isPath, parOf,
  type Grid, type Pt, type HoleRules, type Reference
} from '../src/engine/golf';
import type { Hole, HoleType, Content, Course } from '../src/content/types';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const WORK = join(HERE, '..', 'work');
const OUT_JSON = join(HERE, '..', 'src', 'content', 'holes.json');
const OUT_PNG = join(HERE, '..', 'public', 'holes');

const REGIONS = [
  { id: 'cape-town', label: 'Table Mountain & the Peninsula' },
  { id: 'cape-winelands', label: 'Cape Winelands' },
  { id: 'overberg', label: 'Overberg' },
  { id: 'hex-river', label: 'Hex River Mountains' },
  { id: 'cederberg', label: 'Cederberg' },
  { id: 'groot-winterhoek', label: 'Groot Winterhoek' },
  { id: 'little-karoo', label: 'Little Karoo & the Swartberg' },
  { id: 'garden-route', label: 'Garden Route' },
  { id: 'drakensberg-north', label: 'Northern Drakensberg' },
  { id: 'drakensberg-south', label: 'Southern Drakensberg' },
  { id: 'magaliesberg', label: 'Magaliesberg' }
];
/** Places worth walking to, and places a walk starts from. */
const FLAG_KINDS = new Set(['peak', 'viewpoint', 'hut', 'cave', 'pass', 'waterfall', 'shelter', 'ridge']);
const START_KINDS = new Set(['trailhead', 'camp', 'hut', 'pass', 'picnic', 'viewpoint', 'peak', 'cave', 'waterfall']);
const PAD = 42; // cells of ground kept around a hole, so there is room to go round
const PER_REGION = { tried: 900, solved: 48, course: 6, daily: 16 };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (text: string) => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const WORLD = 256 * 2 ** 12;
const lonToPx = (lon: number) => ((lon + 180) / 360) * WORLD;
const latToPx = (lat: number) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD; };
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

interface Place { name: string; kind: string; at: Pt }
interface Meta { id: string; width: number; height: number; originX: number; originY: number; cell: number }

function loadRegion(id: string) {
  const meta: Meta = JSON.parse(readFileSync(join(WORK, `${id}.json`), 'utf8'));
  const raw = readFileSync(join(WORK, `${id}.heights.u16`));
  const dm = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  const z = new Float32Array(dm.length);
  for (let i = 0; i < dm.length; i++) z[i] = (dm[i] - 1000) / 10;
  const ground = new Uint8Array(readFileSync(join(WORK, `${id}.ground.u8`)));
  const grid = makeGrid(meta.width, meta.height, meta.cell, z, ground);
  const names = JSON.parse(readFileSync(join(REPO, 'data', `map-names-${id}.json`), 'utf8')).names as { name: string; kind: string; lon: string; lat: string }[];
  const places: Place[] = [];
  const seen = new Set<string>();
  for (const n of names) {
    const at: Pt = [Math.round(lonToPx(Number(n.lon)) - meta.originX - 0.5), Math.round(latToPx(Number(n.lat)) - meta.originY - 0.5)];
    if (at[0] < PAD + 4 || at[1] < PAD + 4 || at[0] > meta.width - PAD - 5 || at[1] > meta.height - PAD - 5) continue;
    // Names that are a label, not a place name ("Commonly known as ERF #1", "bushman paintings").
    if (!/^[A-Z]/.test(n.name) || /[#\d]{2,}|known as|4x4/i.test(n.name) || n.name.length > 28) continue;
    const key = `${n.name}|${Math.round(at[0] / 12)}|${Math.round(at[1] / 12)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({ name: n.name, kind: n.kind, at });
  }
  return { meta, grid, places };
}

/** The nearest cell to a place that can be stood on, within about 100 m. */
function standable(g: Grid, [x, y]: Pt): Pt | null {
  let best: Pt | null = null, bd = Infinity;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const nx = x + dx, ny = y + dy;
    if (blockedAt(g, nx, ny) || heightAt(g, nx, ny) < 20) continue;
    const d = Math.hypot(dx, dy) + (isPath(g.ground[ny * g.w + nx]) ? -0.5 : 0);
    if (d < bd) { bd = d; best = [nx, ny]; }
  }
  return best;
}

interface Candidate {
  flag: Place; start: Place | null; a: Pt; b: Pt;
  ideal: number; straightM: number; interest: number; pathShare: number; stopped: boolean;
}

interface Want { minM: number; maxM: number; minMin: number; maxMin: number; relief: number; tried: number }
const FULL: Want = { minM: 900, maxM: 2600, minMin: 18, maxMin: 100, relief: 120, tried: PER_REGION.tried };
/** The first-steps holes: a few hundred metres, a quarter of an hour. */
const SHORT: Want = { minM: 450, maxM: 1000, minMin: 7, maxMin: 20, relief: 50, tried: 500 };

function findCandidates(g: Grid, places: Place[], random: () => number, want: Want = FULL): Candidate[] {
  const flags = places.filter((p) => FLAG_KINDS.has(p.kind));
  const starts = places.filter((p) => START_KINDS.has(p.kind));
  const out: Candidate[] = [];
  let tried = 0;
  const order = flags.map((f) => ({ f, r: random() })).sort((p, q) => p.r - q.r).map((p) => p.f);
  for (const flag of order) {
    if (tried >= want.tried) break;
    const b = standable(g, flag.at);
    if (!b) continue;
    // Named starts within reach, then a few unnamed ones on the compass.
    const near = starts
      .filter((s) => s !== flag)
      .map((s) => ({ s, d: Math.hypot(s.at[0] - b[0], s.at[1] - b[1]) * g.cell }))
      .filter((s) => s.d > want.minM && s.d < want.maxM)
      .sort((p, q) => p.d - q.d)
      .slice(0, 4);
    const options: { start: Place | null; at: Pt }[] = near.map((n) => ({ start: n.s, at: n.s.at }));
    for (let k = 0; k < 3; k++) {
      const ang = random() * Math.PI * 2, len = (want.minM + 100 + random() * (want.maxM - want.minM - 200)) / g.cell;
      options.push({ start: null, at: [Math.round(b[0] + Math.cos(ang) * len), Math.round(b[1] + Math.sin(ang) * len)] });
    }
    for (const o of options) {
      tried++;
      if (o.at[0] < PAD + 2 || o.at[1] < PAD + 2 || o.at[0] > g.w - PAD - 3 || o.at[1] > g.h - PAD - 3) continue;
      const a = standable(g, o.at);
      if (!a || g.grad[a[1] * g.w + a[0]] > 0.45) continue;
      const straightM = Math.hypot(a[0] - b[0], a[1] - b[1]) * g.cell;
      const ideal = fastest(g, a, b);
      if (!ideal || ideal.cost < want.minMin || ideal.cost > want.maxMin) continue;
      const zs = ideal.path.map(([x, y]) => heightAt(g, x, y));
      if (Math.max(...zs) - Math.min(...zs) < want.relief) continue;
      const direct = play(g, { a, b, pins: 0 }, []);
      // A puzzle only if walking straight at the flag is a bad idea.
      if (direct.outcome === 'home' && direct.min < ideal.cost * 1.3) continue;
      const pathShare = ideal.path.filter(([x, y]) => isPath(g.ground[y * g.w + x])).length / ideal.path.length;
      let len = 0;
      for (let i = 1; i < ideal.path.length; i++) len += Math.hypot(ideal.path[i][0] - ideal.path[i - 1][0], ideal.path[i][1] - ideal.path[i - 1][1]) * g.cell;
      const detour = len / straightM;
      // Best where the line bends a fair amount and mixes path with open ground: that is
      // where there is a real choice. A named start is worth a little too.
      const interest = (1 - Math.abs(detour - 1.5)) + (1 - Math.abs(pathShare - 0.5) * 2) * 0.8 + (o.start ? 0.35 : 0) + (direct.outcome !== 'home' ? 0.2 : 0);
      out.push({ flag, start: o.start, a, b, ideal: ideal.cost, straightM, interest, pathShare, stopped: direct.outcome !== 'home' });
    }
  }
  return out.sort((p, q) => q.interest - p.interest);
}

/** Cuts the ground around a hole out of the region and moves the hole onto it. */
function crop(g: Grid, meta: Meta, pts: Pt[]) {
  const x0 = Math.max(0, Math.min(...pts.map((p) => p[0])) - PAD), x1 = Math.min(g.w - 1, Math.max(...pts.map((p) => p[0])) + PAD);
  const y0 = Math.max(0, Math.min(...pts.map((p) => p[1])) - PAD), y1 = Math.min(g.h - 1, Math.max(...pts.map((p) => p[1])) + PAD);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const z = new Float32Array(w * h), ground = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Rounded to the decimetre here, as the picture stores it, so both sides see the same heights.
    z[y * w + x] = Math.round(g.z[(y + y0) * g.w + x + x0] * 10) / 10;
    ground[y * w + x] = g.ground[(y + y0) * g.w + x + x0];
  }
  return { grid: makeGrid(w, h, g.cell, z, ground), ox: meta.originX + x0, oy: meta.originY + y0, move: (p: Pt): Pt => [p[0] - x0, p[1] - y0] };
}

function writePng(id: string, g: Grid) {
  const png = new PNG({ width: g.w, height: g.h });
  for (let i = 0; i < g.w * g.h; i++) {
    const v = Math.max(0, Math.min(65535, Math.round(g.z[i] * 10) + 1000));
    png.data[i * 4] = v >> 8; png.data[i * 4 + 1] = v & 255; png.data[i * 4 + 2] = g.ground[i]; png.data[i * 4 + 3] = 255;
  }
  writeFileSync(join(OUT_PNG, `${id}.png`), PNG.sync.write(png, { colorType: 2, inputHasAlpha: true }));
}

function describe(c: Candidate, g: Grid): string {
  const bearing = (Math.atan2(c.a[0] - c.b[0], -(c.a[1] - c.b[1])) * 180) / Math.PI;
  const side = COMPASS[Math.round(((bearing + 360) % 360) / 45) % 8];
  const rise = Math.round((heightAt(g, c.b[0], c.b[1]) - heightAt(g, c.a[0], c.a[1])) / 10) * 10;
  const from = c.start ? `From ${c.start.name}` : `From the ${side}`;
  return `${from}, ${rise > 40 ? `${rise} m up` : rise < -40 ? `${-rise} m down` : 'much on a level'}`;
}

function build(region: { id: string; label: string }): { holes: Hole[]; course: Course; daily: string[]; tutorial: string[] } {
  const t0 = Date.now();
  const { meta, grid, places } = loadRegion(region.id);
  const random = rng(hash(`contour-golf-${region.id}`));
  const cands = findCandidates(grid, places, random);
  console.log(`${region.id}: ${cands.length} candidates after ${Math.round((Date.now() - t0) / 1000)} s`);
  const holes: (Hole & { interest: number })[] = [];
  const usedFlags = new Map<string, number>();
  const pairs = new Set<string>();
  const ids = new Set<string>();

  /**
   * Cuts the ground out around the free-drawn best line, and has the setter play the hole on
   * that cut-out: it is what the player walks on, so that is where par must come from.
   */
  const make = (c: Candidate, want: HoleType, beacons: { p: Place; at: Pt }[] = [], pinsGiven?: number): (Hole & { interest: number }) | null => {
    const stops = [c.a, ...beacons.map((x) => x.at), c.b];
    const around: Pt[] = [...stops];
    for (let i = 0; i < stops.length - 1; i++) { const leg = fastest(grid, stops[i], stops[i + 1]); if (!leg) return null; around.push(...leg.path); }
    const cut = crop(grid, meta, around);
    if (cut.grid.w > 230 || cut.grid.h > 230) return null;
    const rules: HoleRules = { a: cut.move(c.a), b: cut.move(c.b), pins: pinsGiven ?? (want === 'beacons' ? 3 : c.ideal > 55 ? 5 : 4) };
    if (beacons.length) rules.beacons = beacons.map((x) => cut.move(x.at));
    let ref: Reference | null = solve(cut.grid, rules);
    if (!ref) return null;
    let type: HoleType = want === 'beacons' ? 'beacons' : 'classic';
    if (want === 'energy' && ref.up > 100) {
      // Less energy than the setter's fastest line spends, so the fast line is not open to you.
      // Where the climb cannot be avoided a tenth less is not to be had, so a twentieth is tried too.
      for (const share of [0.9, 0.95]) {
        const budget = Math.round(ref.effort * share);
        const frugal = solve(cut.grid, { ...rules, budget });
        if (frugal && frugal.min > ref.min * 1.02) { ref = frugal; rules.budget = budget; type = 'energy'; break; }
      }
    }
    const free = ref.pins.length - beacons.length;
    // A hole wants at least one pin of thought, and nobody wants a two-hour hole.
    if (free < 1 || ref.min > 110) return null;
    let id = `${region.id}-${slug(c.flag.name)}`;
    for (let n = 2; ids.has(id); n++) id = `${region.id}-${slug(c.flag.name)}-${n}`;
    const difficulty = ref.min > 65 ? 3 : ref.min > 35 ? 2 : 1;
    return {
      id, region: region.id, type, title: c.flag.name, kind: c.flag.kind, about: describe(c, grid),
      start: c.start?.name ?? null,
      a: rules.a, b: rules.b, pins: rules.pins, budget: rules.budget,
      beacons: rules.beacons?.map((at, i) => ({ at, name: beacons[i].p.name })),
      ref: { pins: ref.pins, min: Math.round(ref.min * 100) / 100, effort: Math.round(ref.effort), m: Math.round(ref.m), up: Math.round(ref.up) },
      par: parOf(ref.min),
      grid: { w: cut.grid.w, h: cut.grid.h, cell: Math.round(grid.cell * 1000) / 1000, ox: cut.ox, oy: cut.oy },
      difficulty, interest: c.interest,
      _grid: cut.grid
    } as Hole & { interest: number; _grid: Grid };
  };

  let solved = 0;
  for (const c of cands) {
    if (solved >= PER_REGION.solved) break;
    if ((usedFlags.get(c.flag.name) ?? 0) >= 2) continue;
    // Not the hole just made, walked backwards.
    if (c.start && pairs.has(`${c.flag.name}>${c.start.name}`)) continue;
    solved++;
    const kindRoll = random();
    let hole: (Hole & { interest: number }) | null = null;
    if (kindRoll < 0.22) {
      // Beacons: two other named places near the line, in any order, then the flag.
      const mid: Pt = [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2];
      const reach = (c.straightM / grid.cell) * 0.75;
      const near = places
        .filter((p) => p !== c.flag && p !== c.start && Math.hypot(p.at[0] - mid[0], p.at[1] - mid[1]) < reach)
        .filter((p) => Math.hypot(p.at[0] - c.a[0], p.at[1] - c.a[1]) > 12 && Math.hypot(p.at[0] - c.b[0], p.at[1] - c.b[1]) > 12)
        .map((p) => ({ p, at: standable(grid, p.at), r: random() }))
        .filter((p): p is { p: Place; at: Pt; r: number } => !!p.at)
        .sort((p, q) => p.r - q.r);
      const picked: { p: Place; at: Pt }[] = [];
      for (const n of near) {
        if (picked.every((q) => Math.hypot(q.at[0] - n.at[0], q.at[1] - n.at[1]) > 14 && q.p.name !== n.p.name)) picked.push(n);
        if (picked.length === 2) break;
      }
      if (picked.length === 2) hole = make(c, 'beacons', picked);
    }
    hole ??= make(c, kindRoll < 0.5 ? 'energy' : 'classic');
    process.stdout.write(hole ? (hole.type === 'classic' ? '.' : hole.type === 'energy' ? 'e' : 'b') : 'x');
    if (!hole) continue;
    ids.add(hole.id);
    usedFlags.set(c.flag.name, (usedFlags.get(c.flag.name) ?? 0) + 1);
    if (c.start) pairs.add(`${c.start.name}>${c.flag.name}`);
    holes.push(hole);
  }
  process.stdout.write('\n');

  // The course: six holes that teach as they go. Easy first, one new rule at a time, an
  // easier hole after a hard one, the longest last.
  const pool = [...holes].sort((p, q) => q.interest - p.interest);
  const taken = new Set<string>();
  const flagsTaken = new Set<string>();
  const pick = (want: (h: Hole) => boolean, score: (h: Hole) => number): Hole | null => {
    const options = pool.filter((h) => !taken.has(h.id) && !flagsTaken.has(h.title) && want(h)).sort((p, q) => score(p) - score(q));
    const h = options[0] ?? null;
    if (h) { taken.add(h.id); flagsTaken.add(h.title); }
    return h;
  };
  const plan: [(h: Hole) => boolean, (h: Hole) => number][] = [
    [(h) => h.type === 'classic', (h) => h.ref.min],                                      // the shortest
    [(h) => h.type === 'classic' && h.difficulty <= 2, (h) => Math.abs(h.ref.min - 35)],
    [(h) => h.type === 'energy', (h) => h.ref.min],
    [(h) => h.type === 'classic', (h) => Math.abs(h.ref.min - 50)],
    [(h) => h.type === 'beacons', (h) => h.ref.min],
    [(h) => h.type === 'classic', (h) => -h.ref.min]                                      // the longest
  ];
  const courseHoles: Hole[] = [];
  for (const [want, score] of plan) {
    const h = pick(want, score) ?? pick((x) => x.type === 'classic', score) ?? pick(() => true, score);
    if (h) courseHoles.push(h);
  }
  const daily = pool.filter((h) => !taken.has(h.id)).slice(0, PER_REGION.daily);

  // First steps, on Cape Town's ground: three short holes, each picked for one lesson.
  const tutorial: Hole[] = [];
  if (region.id === 'cape-town') {
    const short = findCandidates(grid, places, rng(hash('first-steps')), SHORT);
    const lessons: ((c: Candidate) => boolean)[] = [
      (c) => c.pathShare < 0.25 && !c.stopped,   // open ground: bend the line round the steep part
      (c) => c.pathShare > 0.6 && !c.stopped,    // a path most of the way: yellow pins
      (c) => c.stopped                           // the straight line is stopped: go round
    ];
    const used = new Set<string>(courseHoles.map((h) => h.title));
    for (const lesson of lessons) {
      let made = 0;
      // Where no short hole fits the lesson, any short hole will do.
      for (const c of [...short.filter(lesson), ...short].filter((x) => !used.has(x.flag.name))) {
        if (made++ >= 12) break;
        const h = make(c, 'classic', [], 2);
        process.stdout.write(h ? 't' : 'x');
        if (!h) continue;
        h.difficulty = 1;
        ids.add(h.id); used.add(c.flag.name); tutorial.push(h);
        break;
      }
    }
    process.stdout.write('\n');
  }
  const kept = [...tutorial, ...courseHoles, ...daily];
  for (const h of kept) writePng(h.id, (h as unknown as { _grid: Grid })._grid);
  const clean = kept.map((h) => { const { interest: _i, _grid: _g, ...rest } = h as Hole & { interest: number; _grid: Grid }; return rest as Hole; });
  const types = (t: HoleType) => clean.filter((h) => h.type === t).length;
  console.log(`${region.id}: ${places.length} places, ${cands.length} candidates, ${holes.length} holes made; kept ${clean.length} ` +
    `(${types('classic')} classic, ${types('energy')} energy, ${types('beacons')} beacons) in ${Math.round((Date.now() - t0) / 1000)} s`);
  return {
    holes: clean,
    tutorial: tutorial.length === 3 ? tutorial.map((h) => h.id) : [],
    course: { id: region.id, title: region.label, region: region.id, holes: courseHoles.map((h) => h.id) },
    daily: daily.map((h) => h.id)
  };
}

// The holes that are being played, on new heights:
//   tsx tools/generate.ts --remake      after `npm run grid`, when a region's terrain has been built again
// Every hole keeps its name, its start and flag, its rectangle of ground, its pins and its place in the
// courses and the daily holes, so nobody's scores, challenges or days are lost. Only the heights under it,
// the setter's line and par are made again. A hole the setter can no longer play is said, and nothing is written.
if (process.argv.includes('--remake')) {
  const content: Content = JSON.parse(readFileSync(OUT_JSON, 'utf8'));
  const regions = new Map<string, ReturnType<typeof loadRegion>>();
  const lost: string[] = [], grids = new Map<string, Grid>();
  let parMoved = 0, most = 0;
  for (const h of content.holes) {
    if (!regions.has(h.region)) regions.set(h.region, loadRegion(h.region));
    const { meta, grid: g } = regions.get(h.region)!;
    const x0 = h.grid.ox - meta.originX, y0 = h.grid.oy - meta.originY, { w, h: hh } = h.grid;
    if (x0 < 0 || y0 < 0 || x0 + w > g.w || y0 + hh > g.h) { lost.push(`${h.id}: its ground is no longer inside the region`); continue; }
    const z = new Float32Array(w * hh), ground = new Uint8Array(w * hh);
    for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
      z[y * w + x] = Math.round(g.z[(y + y0) * g.w + x + x0] * 10) / 10;
      ground[y * w + x] = g.ground[(y + y0) * g.w + x + x0];
    }
    const cut = makeGrid(w, hh, g.cell, z, ground);
    const rules: HoleRules = { a: h.a, b: h.b, pins: h.pins };
    if (h.beacons) rules.beacons = h.beacons.map((b) => b.at);
    let ref: Reference | null = solve(cut, rules);
    if (ref && h.type === 'energy') {
      // As when the hole was made: less energy than the setter's fastest line spends, on a line that still
      // wants a pin. Failing that the energy the hole had, and failing that the least the new ground allows.
      const fast = ref, free = (f: Reference) => f.pins.length - (h.beacons?.length ?? 0) >= 1;
      const tries: [number, boolean][] = [[Math.round(fast.effort * 0.9), true], [Math.round(fast.effort * 0.95), true], [h.budget!, false],
        ...[0.97, 0.98, 0.99, 1].map((share): [number, boolean] => [Math.ceil(fast.effort * share), false])];
      let frugal: Reference | null = null;
      for (const [budget, slower] of tries) {
        const f = solve(cut, { ...rules, budget });
        if (f && free(f) && (!slower || f.min > fast.min * 1.02)) { frugal = f; rules.budget = budget; break; }
      }
      ref = frugal;
    }
    if (!ref || ref.pins.length - (h.beacons?.length ?? 0) < 1) { lost.push(`${h.id}: the setter can no longer play it`); continue; }
    const par = parOf(ref.min);
    if (h.type === 'energy' && rules.budget !== h.budget) console.log(`${h.id}: energy ${h.budget} -> ${rules.budget}`);
    if (par !== h.par) { parMoved++; most = Math.max(most, Math.abs(par - h.par)); }
    h.budget = rules.budget;
    h.ref = { pins: ref.pins, min: Math.round(ref.min * 100) / 100, effort: Math.round(ref.effort), m: Math.round(ref.m), up: Math.round(ref.up) };
    h.par = par;
    grids.set(h.id, cut);
  }
  if (lost.length) { console.error(`Nothing written:\n  ${lost.join('\n  ')}`); process.exit(1); }
  for (const [id, g] of grids) writePng(id, g);
  content.made = new Date().toISOString().slice(0, 10);
  writeFileSync(OUT_JSON, JSON.stringify(content));
  console.log(`${content.holes.length} holes on new heights; par moved on ${parMoved}, by ${most} min at most`);
  process.exit(0);
}

// One region a run, so the regions can be made side by side:
//   tsx tools/generate.ts cape-town     makes that region: work/built-cape-town.json and its pictures
//   tsx tools/generate.ts               makes every region in turn, then puts them together
//   tsx tools/generate.ts --assemble    only puts together what has been made
mkdirSync(OUT_PNG, { recursive: true });
type Built = ReturnType<typeof build>;
const args = process.argv.slice(2);
if (!args.includes('--assemble')) {
  for (const region of REGIONS.filter((r) => !args.length || args.includes(r.id))) {
    for (const f of readdirSync(OUT_PNG)) if (f.startsWith(`${region.id}-`)) rmSync(join(OUT_PNG, f));
    writeFileSync(join(WORK, `built-${region.id}.json`), JSON.stringify(build(region)));
  }
}
const built: Built[] = REGIONS.filter((r) => existsSync(join(WORK, `built-${r.id}.json`))).map((r) => JSON.parse(readFileSync(join(WORK, `built-${r.id}.json`), 'utf8')));
const holes = built.flatMap((b) => b.holes);

// First steps: three gentle Cape Town holes, picked for what each one teaches.
const capeTown = built.find((b) => b.course.region === 'cape-town');
const courses: Course[] = built.map((b) => b.course);
const dailyIds = built.map((b) => b.daily);
if (capeTown?.tutorial.length) courses.unshift({ id: 'first-steps', title: 'First steps', region: 'cape-town', holes: capeTown.tutorial, tutorial: true });
// The daily pool, regions taking turns, so two days running are rarely the same mountains.
const taking = (lists: string[][]) => { const out: string[] = []; for (let i = 0; lists.some((ids) => i < ids.length); i++) for (const ids of lists) if (i < ids.length) out.push(ids[i]); return out; };
// The first days were dealt from the five regions the game opened with (24 December 2026). Those days
// stay as they were played, so adding a region never changes a daily hole that has been and gone or
// is being played; the regions added since join from the day after.
const OPENING = ['cape-town', 'cape-winelands', 'overberg', 'hex-river', 'cederberg'];
const SETTLED_DAYS = 14;
const settled = taking(built.filter((b) => OPENING.includes(b.course.region)).map((b) => b.daily)).slice(0, SETTLED_DAYS);
const daily: string[] = [...settled, ...taking(dailyIds).filter((id) => !settled.includes(id))];

const content: Content = { made: new Date().toISOString().slice(0, 10), regions: REGIONS.filter((r) => built.some((b) => b.course.region === r.id)), holes, courses, daily };
writeFileSync(OUT_JSON, JSON.stringify(content));
console.log(`${holes.length} holes, ${courses.length} courses, ${daily.length} daily holes -> ${OUT_JSON}`);
