/**
 * Contour Golf's rules, with nothing of the screen in them: the generator (tools/generate.ts)
 * and the browser run this same file, so a par worked out when the holes are made is the par
 * the player is measured against.
 *
 * Positions are in grid cells, x east and y south. One cell is one zoom-12 map pixel.
 */

export type Pt = [number, number];

/** Heights and what is on the ground. Built by makeGrid. */
export interface Grid {
  w: number;
  h: number;
  /** Metres across one cell. */
  cell: number;
  /** Height in metres. */
  z: Float32Array;
  /** Bit 0 path or road; bits 1-3 land cover; bits 4-5 water. See tools/build_grid.py. */
  ground: Uint8Array;
  /** How steep the ground itself is (rise over run), whichever way you cross it. */
  grad: Float32Array;
}

export const isPath = (g: number) => (g & 1) === 1;
export const coverOf = (g: number) => (g >> 1) & 7;
export const waterOf = (g: number) => (g >> 4) & 3;

/** Ground steeper than this, off a path, cannot be walked: about 42 degrees. */
export const CLIFF = 0.9;
/** How fast each cover lets you go off a path: unmapped (mostly fynbos), wood, fynbos, rock, grass, sand, vineyard. */
const COVER_SPEED = [0.7, 0.45, 0.6, 0.85, 0.9, 0.6, 0.8];
/** A stream slows a crossing to this share of your speed. */
const STREAM_SPEED = 0.3;
/** Cells per sample of a walked line: about 16 m. */
const SUB = 0.5;
/** A pin within this many cells of a path is on it (about 70 m). */
const PATH_REACH = 2.3;
/** A line passes a beacon if it comes within this many cells (about 65 m). */
export const BEACON_REACH = 2;
/** Energy spent per metre climbed, in metres of level walking. Coming down is free. */
export const CLIMB_COST = 10;

export function makeGrid(w: number, h: number, cell: number, z: Float32Array, ground: Uint8Array): Grid {
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    grad[i] = Math.hypot((z[i + 1] - z[i - 1]) / (2 * cell), (z[i + w] - z[i - w]) / (2 * cell));
  }
  return { w, h, cell, z, ground, grad };
}

const inside = (g: Grid, x: number, y: number) => x >= 0 && y >= 0 && x <= g.w - 1 && y <= g.h - 1;
const index = (g: Grid, x: number, y: number) =>
  Math.max(0, Math.min(g.h - 1, Math.round(y))) * g.w + Math.max(0, Math.min(g.w - 1, Math.round(x)));

/** Height at any position, read smoothly between cells. */
export function heightAt(g: Grid, x: number, y: number): number {
  const cx = Math.max(0, Math.min(g.w - 1.001, x)), cy = Math.max(0, Math.min(g.h - 1.001, y));
  const xi = Math.floor(cx), yi = Math.floor(cy), fx = cx - xi, fy = cy - yi, i = yi * g.w + xi;
  return (g.z[i] * (1 - fx) + g.z[i + 1] * fx) * (1 - fy) + (g.z[i + g.w] * (1 - fx) + g.z[i + g.w + 1] * fx) * fy;
}

export type Block = 'cliff' | 'water' | 'sea' | 'edge';

/** Why a cell cannot be stood on, off a path. Null if it can. The map draws these. */
export function blockedAt(g: Grid, x: number, y: number): Block | null {
  const i = index(g, x, y);
  if (g.z[i] <= 0.5) return 'sea';
  if (isPath(g.ground[i])) return null;
  if (waterOf(g.ground[i]) >= 2) return 'water';
  if (g.grad[i] > CLIFF) return 'cliff';
  return null;
}

/**
 * Minutes to walk one short step, or Infinity if it cannot be walked.
 *
 * Tobler's hiking function gives the speed for the slope you walk along: 5 km/h on the level,
 * fastest slightly downhill, slow both steeply up and steeply down. On a path that is all.
 * Off a path you are slowed again by how steep the ground is across your feet and by what
 * grows on it, a stream costs time, and a cliff, a river, a dam or the sea stops you.
 */
export function stepMinutes(g: Grid, x0: number, y0: number, x1: number, y1: number): number {
  if (!inside(g, x1, y1)) return Infinity;
  const L = Math.hypot(x1 - x0, y1 - y0) * g.cell;
  const h0 = heightAt(g, x0, y0), h1 = heightAt(g, x1, y1);
  if (h0 <= 0.5 || h1 <= 0.5) return Infinity;
  const i = index(g, (x0 + x1) / 2, (y0 + y1) / 2);
  const ground = g.ground[i];
  let kmh = 6 * Math.exp(-3.5 * Math.abs((h1 - h0) / L + 0.05));
  if (!isPath(ground)) {
    if (waterOf(ground) >= 2) return Infinity;
    const steep = g.grad[i];
    if (steep > CLIFF) return Infinity;
    kmh *= Math.exp(-1.2 * steep) * COVER_SPEED[coverOf(ground)] * (waterOf(ground) === 1 ? STREAM_SPEED : 1);
  }
  return L / ((kmh * 1000) / 60);
}

export interface Sample {
  x: number;
  y: number;
  /** Minutes, metres and energy from the start to here. */
  min: number;
  m: number;
  effort: number;
  /** Height here, in metres. */
  z: number;
  /** How hard this step was, for colouring the line: 0 easy, 1 steep, 2 very steep. */
  hard: 0 | 1 | 2;
  path: boolean;
}

export interface Walk {
  samples: Sample[];
  min: number;
  m: number;
  /** Metres climbed. */
  up: number;
  effort: number;
  stopped: null | { why: Block; degrees: number };
}

/** Walks a line of points, straight from each to the next, and reports every step. */
export function walk(g: Grid, points: Pt[]): Walk {
  const first = points[0];
  const samples: Sample[] = [{ x: first[0], y: first[1], min: 0, m: 0, effort: 0, z: heightAt(g, first[0], first[1]), hard: 0, path: isPath(g.ground[index(g, first[0], first[1])]) }];
  let min = 0, m = 0, up = 0, effort = 0;
  for (let p = 0; p < points.length - 1; p++) {
    const [ax, ay] = points[p], [bx, by] = points[p + 1];
    if (ax === bx && ay === by) continue; // a point given twice is no step at all
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / SUB));
    for (let k = 0; k < n; k++) {
      const x0 = ax + ((bx - ax) * k) / n, y0 = ay + ((by - ay) * k) / n;
      const x1 = ax + ((bx - ax) * (k + 1)) / n, y1 = ay + ((by - ay) * (k + 1)) / n;
      const t = stepMinutes(g, x0, y0, x1, y1);
      if (!Number.isFinite(t)) {
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        const why: Block = !inside(g, x1, y1) ? 'edge' : heightAt(g, x1, y1) <= 0.5 || heightAt(g, x0, y0) <= 0.5 ? 'sea' : blockedAt(g, mx, my) ?? 'cliff';
        return { samples, min, m, up, effort, stopped: { why, degrees: Math.round((Math.atan(g.grad[index(g, mx, my)]) * 180) / Math.PI) } };
      }
      const L = Math.hypot(x1 - x0, y1 - y0) * g.cell, z1 = heightAt(g, x1, y1), dh = z1 - heightAt(g, x0, y0);
      min += t; m += L; effort += L + CLIMB_COST * Math.max(0, dh);
      if (dh > 0) up += dh;
      const path = isPath(g.ground[index(g, x1, y1)]);
      const s = Math.abs(dh / L) + (path ? 0 : g.grad[index(g, x1, y1)] * 0.5);
      samples.push({ x: x1, y: y1, min, m, effort, z: z1, hard: s < 0.3 ? 0 : s < 0.6 ? 1 : 2, path });
    }
  }
  return { samples, min, m, up, effort, stopped: null };
}

// ---- finding lines -------------------------------------------------------------------------

const MOVES: Pt[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];

function edgeCost(g: Grid, x0: number, y0: number, x1: number, y1: number, effortWeight: number): number {
  const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / SUB);
  let t = 0;
  for (let k = 0; k < n; k++) {
    const ax = x0 + ((x1 - x0) * k) / n, ay = y0 + ((y1 - y0) * k) / n, bx = x0 + ((x1 - x0) * (k + 1)) / n, by = y0 + ((y1 - y0) * (k + 1)) / n;
    t += stepMinutes(g, ax, ay, bx, by);
    if (t === Infinity) return t;
    if (effortWeight) t += effortWeight * (Math.hypot(bx - ax, by - ay) * g.cell + CLIMB_COST * Math.max(0, heightAt(g, bx, by) - heightAt(g, ax, ay)));
  }
  return t;
}

export interface Found { cost: number; path: Pt[] }

/**
 * The cheapest way between two cells over the grid's own steps (Dijkstra, sixteen directions).
 * onlyPath keeps it to steps from path cell to path cell. effortWeight adds that many minutes
 * for every unit of energy, which bends the line towards less climbing.
 */
export function fastest(g: Grid, a: Pt, b: Pt, opts: { pad?: number; onlyPath?: boolean; effortWeight?: number } = {}): Found | null {
  const pad = opts.pad ?? 45, onlyPath = opts.onlyPath ?? false, ew = opts.effortWeight ?? 0;
  const xa = Math.max(1, Math.min(a[0], b[0]) - pad), xb = Math.min(g.w - 2, Math.max(a[0], b[0]) + pad);
  const ya = Math.max(1, Math.min(a[1], b[1]) - pad), yb = Math.min(g.h - 2, Math.max(a[1], b[1]) + pad);
  const w = xb - xa + 1, h = yb - ya + 1;
  if (w <= 0 || h <= 0) return null;
  const dist = new Float64Array(w * h).fill(Infinity), prev = new Int32Array(w * h).fill(-1);
  // A binary heap in two parallel arrays.
  const hc: number[] = [], hn: number[] = [];
  const push = (c: number, n: number) => {
    let i = hc.length; hc.push(c); hn.push(n);
    while (i > 0) { const p = (i - 1) >> 1; if (hc[p] <= hc[i]) break; [hc[p], hc[i]] = [hc[i], hc[p]]; [hn[p], hn[i]] = [hn[i], hn[p]]; i = p; }
  };
  const pop = (): [number, number] => {
    const c = hc[0], n = hn[0], lc = hc.pop()!, ln = hn.pop()!;
    if (hc.length) {
      hc[0] = lc; hn[0] = ln;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let s = i;
        if (l < hc.length && hc[l] < hc[s]) s = l;
        if (r < hc.length && hc[r] < hc[s]) s = r;
        if (s === i) break;
        [hc[s], hc[i]] = [hc[i], hc[s]]; [hn[s], hn[i]] = [hn[i], hn[s]]; i = s;
      }
    }
    return [c, n];
  };
  const start = (a[1] - ya) * w + (a[0] - xa), goal = (b[1] - ya) * w + (b[0] - xa);
  if (start < 0 || goal < 0 || start >= w * h || goal >= w * h) return null;
  const moves = onlyPath ? MOVES.slice(0, 8) : MOVES;
  dist[start] = 0; push(0, start);
  while (hc.length) {
    const [c, n] = pop();
    if (c > dist[n]) continue;
    if (n === goal) break;
    const x = (n % w) + xa, y = Math.floor(n / w) + ya;
    for (const [dx, dy] of moves) {
      const nx = x + dx, ny = y + dy;
      if (nx < xa || nx > xb || ny < ya || ny > yb) continue;
      if (onlyPath && !isPath(g.ground[ny * g.w + nx])) continue;
      const e = edgeCost(g, x, y, nx, ny, ew);
      if (e === Infinity) continue;
      const m = (ny - ya) * w + (nx - xa);
      if (c + e < dist[m]) { dist[m] = c + e; prev[m] = n; push(c + e, m); }
    }
  }
  if (dist[goal] === Infinity) return null;
  const path: Pt[] = [];
  for (let n = goal; n !== -1; n = prev[n]) path.push([(n % w) + xa, Math.floor(n / w) + ya]);
  return { cost: dist[goal], path: path.reverse() };
}

/** The path cell a point sits on or beside, if any. A pin there follows the path. */
export function snapToPath(g: Grid, [x, y]: Pt): Pt | null {
  let best: Pt | null = null, bd = PATH_REACH;
  const cx = Math.round(x), cy = Math.round(y);
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const nx = cx + dx, ny = cy + dy;
    if (nx < 1 || ny < 1 || nx >= g.w - 1 || ny >= g.h - 1 || !isPath(g.ground[ny * g.w + nx])) continue;
    const d = Math.hypot(nx - x, ny - y);
    if (d < bd) { bd = d; best = [nx, ny]; }
  }
  return best;
}

/**
 * The line the hiker really walks for a list of points. Between two points that both sit on
 * paths the hiker follows the paths, when that is quicker than going straight or straight
 * is blocked. Everywhere else it is a straight leg.
 */
const alongCache = new WeakMap<Grid, Map<number, Found | null>>();
/** The way along the paths between two path cells. Remembered: the same leg is asked for again and again while pins are moved. */
function alongPaths(g: Grid, pa: Pt, qa: Pt): Found | null {
  let cache = alongCache.get(g);
  if (!cache) { cache = new Map(); alongCache.set(g, cache); }
  const key = (pa[1] * g.w + pa[0]) * g.w * g.h + (qa[1] * g.w + qa[0]);
  let hit = cache.get(key);
  if (hit === undefined) { hit = fastest(g, pa, qa, { pad: 70, onlyPath: true }); cache.set(key, hit); }
  return hit;
}

export function expand(g: Grid, points: Pt[]): Pt[] {
  const out: Pt[] = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i], q = points[i + 1], pa = snapToPath(g, p), qa = snapToPath(g, q);
    if (pa && qa && (pa[0] !== qa[0] || pa[1] !== qa[1])) {
      const along = alongPaths(g, pa, qa);
      if (along) {
        const straight = walk(g, [p, q]);
        if (straight.stopped || along.cost < straight.min) {
          out.push(...(p[0] === pa[0] && p[1] === pa[1] ? along.path.slice(1) : along.path));
          if (q[0] !== qa[0] || q[1] !== qa[1]) out.push(q);
          continue;
        }
      }
    }
    out.push(q);
  }
  return out;
}

// ---- a hole --------------------------------------------------------------------------------

export interface HoleRules {
  /** Start and flag. */
  a: Pt;
  b: Pt;
  /** How many pins the player may place. */
  pins: number;
  /** Beacons the line must pass, in any order, before the flag. */
  beacons?: Pt[];
  /** Energy the player has. Absent: no limit. */
  budget?: number;
}

export type Outcome = 'home' | Block | 'spent' | 'missed';

export interface Result extends Walk {
  outcome: Outcome;
  /** The line walked, after paths were followed. */
  line: Pt[];
  /** How many beacons the line did not pass. */
  missed: number;
}

/** Plays a hole with the player's pins, in order. */
export function play(g: Grid, hole: HoleRules, pins: Pt[]): Result {
  const line = expand(g, [hole.a, ...pins, hole.b]);
  const w = walk(g, line);
  let outcome: Outcome = w.stopped ? w.stopped.why : 'home';
  if (hole.budget !== undefined) {
    const cut = w.samples.findIndex((s) => s.effort > hole.budget!);
    if (cut > 0) {
      w.samples.length = cut;
      const last = w.samples[cut - 1];
      w.min = last.min; w.m = last.m; w.effort = last.effort; w.stopped = null;
      outcome = 'spent';
    }
  }
  let missed = 0;
  for (const [bx, by] of hole.beacons ?? []) {
    if (!w.samples.some((s) => Math.hypot(s.x - bx, s.y - by) <= BEACON_REACH)) missed++;
  }
  if (outcome === 'home' && missed) outcome = 'missed';
  return { ...w, outcome, line, missed };
}

// ---- the setter's line: what par is measured from -------------------------------------------

export interface Reference { pins: Pt[]; min: number; effort: number; m: number; up: number }

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((it, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [it, ...rest]));
}

/** How far a point is from a line of points, in cells. */
function offLine([px, py]: Pt, line: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
    const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (d < best) best = d;
  }
  return best;
}

/**
 * The course setter's answer to a hole: a good set of pins under the hole's own rules.
 * Not proven best, and a player who beats it has earned it.
 *
 * It takes the cheapest free-drawn line through the beacons and boils it down to a few pins,
 * the way a drawn line is simplified: the point furthest off the chord, then the next. Then
 * it nudges each pin while that helps. A line that is stopped is scored by how far it got,
 * so nudging can walk a pin round the corner that stopped it.
 */
/** The least distance, in cells, between any two of the setter's pins. */
export const SETTER_GAP = 5;

export function solve(g: Grid, hole: HoleRules): Reference | null {
  const found: { best: Reference | null } = { best: null };
  const same = (p: Pt, q: Pt) => p[0] === q[0] && p[1] === q[1];
  /** Lower is better: minutes for a line that gets home, and a large number less the metres walked for one that does not. */
  const score = (pins: Pt[]): number => {
    // The setter keeps its pins apart, and off the start and the flag: a line that needs two
    // pins a thumb's width apart is no fun to copy on a phone.
    const all = [hole.a, ...pins, hole.b];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      if (Math.hypot(all[i][0] - all[j][0], all[i][1] - all[j][1]) < SETTER_GAP) return 2e7;
    }
    const r = play(g, hole, pins);
    if (r.outcome !== 'home') return 1e7 - r.m;
    if (!found.best || r.min < found.best.min - 1e-9) {
      found.best = { pins: pins.map((p) => [p[0], p[1]] as Pt), min: r.min, effort: r.effort, m: r.m, up: r.up };
    }
    return r.min;
  };
  const isBeacon = (p: Pt) => (hole.beacons ?? []).some((b) => same(b, p));
  const nudge = (start: Pt[], startScore: number) => {
    let pins = start, sc = startScore;
    for (const step of [4, 2, 1]) {
      for (let round = 0; round < 2; round++) {
        const before = sc;
        for (let i = 0; i < pins.length; i++) {
          if (isBeacon(pins[i])) continue;
          for (const [dx, dy] of MOVES.slice(0, 8)) {
            const moved: Pt = [pins[i][0] + dx * step, pins[i][1] + dy * step];
            if (moved[0] < 2 || moved[1] < 2 || moved[0] > g.w - 3 || moved[1] > g.h - 3) continue;
            const tried = pins.map((p, j) => (j === i ? snapToPath(g, moved) ?? moved : p));
            const t = score(tried);
            if (t < sc - 1e-9) { sc = t; pins = tried; }
          }
        }
        if (sc > before - 1e-9) break;
      }
    }
  };

  const seeds: { pins: Pt[]; score: number }[] = [];
  // With an energy budget, also try lines bent towards less climbing.
  const weights = hole.budget !== undefined ? [0, 0.004, 0.01, 0.03] : [0];
  for (const order of permutations(hole.beacons ?? [])) {
    for (const ew of weights) {
      const stops = [hole.a, ...order, hole.b];
      const ideal: Pt[] = [];
      const kept: number[] = [0]; // indexes of the ideal line that are pinned: its ends and the beacons
      let ok = true;
      for (let i = 0; i < stops.length - 1 && ok; i++) {
        const leg = fastest(g, stops[i], stops[i + 1], { effortWeight: ew });
        if (!leg) { ok = false; break; }
        ideal.push(...(i ? leg.path.slice(1) : leg.path));
        kept.push(ideal.length - 1);
      }
      if (!ok) continue;
      const fixed = new Set(kept);
      for (let k = 0; ; k++) {
        const pins = kept.slice(1, -1).map((v) => (fixed.has(v) ? ideal[v] : snapToPath(g, ideal[v]) ?? ideal[v]));
        seeds.push({ pins, score: score(pins) });
        if (k === hole.pins) break;
        // The point of the ideal line furthest from the chords between the points kept so far.
        let far = -1, fd = 0.75;
        for (let c = 0; c < kept.length - 1; c++) {
          for (let v = kept[c] + 1; v < kept[c + 1]; v++) {
            const d = offLine(ideal[v], [ideal[kept[c]], ideal[kept[c + 1]]]);
            if (d > fd) { fd = d; far = v; }
          }
        }
        if (far < 0) break;
        kept.push(far);
        kept.sort((p, q) => p - q);
      }
    }
  }
  // Nudge the most promising few.
  seeds.sort((p, q) => p.score - q.score);
  for (const seed of seeds.slice(0, 3)) nudge(seed.pins, seed.score);
  return found.best;
}

// ---- scoring -------------------------------------------------------------------------------

/** Par: the setter's time and a tenth, in whole minutes. */
export const parOf = (setterMin: number) => Math.ceil(setterMin * 1.1);

export type Grade = 'ace' | 'birdie' | 'par' | 'bogey' | 'double' | 'long';

/** How a finished walk rates against the setter's time. */
export function grade(min: number, setterMin: number): Grade {
  const r = min / setterMin;
  if (r < 0.995) return 'ace';
  if (r <= 1.03) return 'birdie';
  if (Math.round(min) <= parOf(setterMin)) return 'par';
  if (r <= 1.25) return 'bogey';
  if (r <= 1.5) return 'double';
  return 'long';
}

export const GRADE_NAME: Record<Grade, string> = {
  ace: 'Ace', birdie: 'Birdie', par: 'Par', bogey: 'Bogey', double: 'Double bogey', long: 'The long way round'
};

/** Stars for a finished hole: three for a birdie or better, two for par, one for getting there. */
export const starsOf = (gr: Grade): 1 | 2 | 3 => (gr === 'ace' || gr === 'birdie' ? 3 : gr === 'par' ? 2 : 1);
