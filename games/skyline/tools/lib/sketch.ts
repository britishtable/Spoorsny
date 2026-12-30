/**
 * Turns what can be seen into lines a pen could draw: ridges where near ground hides far ground,
 * strokes down the slopes away from the light, and a few level lines on the water.
 */
import { castRay, highestBeyond, lift, bearing, distance, travel, turn, type Eye, type Ground, type LonLat, type Ray } from './sight';
import { random } from '../../src/engine/random';
import { SHEET_H, SHEET_W, type Ridge } from '../../src/content/types';

export interface Frame { bearing: number; fov: number; tall: number; /** Angle above level at the top of the sheet. */ top: number }
/** Sheet units to a degree, across and up. */
export const across = (f: Frame) => SHEET_W / f.fov;
export const toSheet = (f: Frame, az: number, el: number): [number, number] =>
  [SHEET_W / 2 + turn(f.bearing, az) * across(f), (f.top - el) * across(f) * f.tall];

const COLS = 1000;
interface Crest { i: number; el: number; d: number; gap: number }
interface Track { pts: Crest[]; last: number }

/** The ground drops out of sight behind this sample by more than the going distance between samples. */
function crests(ray: Ray, i: number): Crest[] {
  const out: Crest[] = [], n = ray.d.length;
  for (let k = 0; k < n; k++) {
    const gap = k === n - 1 ? Infinity : ray.d[k + 1] - ray.d[k];
    if (gap > Math.max(70, ray.d[k] * 0.012)) out.push({ i, el: ray.el[k], d: ray.d[k], gap: k === n - 1 ? 1 : gap / (ray.d[k] + gap) });
  }
  return out;
}
/** Joins the crests of neighbouring bearings into ridge lines, nearest in distance first. */
function join(cols: Crest[][], degPerCol: number): Track[] {
  const tracks: Track[] = [];
  let live: Track[] = [];
  cols.forEach((col, i) => {
    live = live.filter((t) => i - t.last <= 2);
    const pairs: [number, Track, Crest][] = [];
    for (const t of live) for (const c of col) {
      const p = t.pts[t.pts.length - 1], far = Math.abs(Math.log(c.d / p.d)), up = Math.abs(c.el - p.el);
      if (far < 0.1 && up < degPerCol * 6 * (i - t.last) + 0.02) pairs.push([far + up * 0.05, t, c]);
    }
    pairs.sort((a, b) => a[0] - b[0]);
    const usedT = new Set<Track>(), usedC = new Set<Crest>();
    for (const [, t, c] of pairs) if (!usedT.has(t) && !usedC.has(c)) { usedT.add(t); usedC.add(c); t.pts.push(c); t.last = i; }
    for (const c of col) if (!usedC.has(c)) { const t = { pts: [c], last: i }; tracks.push(t); live.push(t); }
  });
  return tracks;
}
/** Drops points that a straight line between their neighbours already shows (Douglas-Peucker). */
export function thin(p: [number, number][], tol: number): [number, number][] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [x1, y1] = p[a], dx = p[b][0] - x1, dy = p[b][1] - y1, l = Math.hypot(dx, dy) || 1;
    let far = tol, at = -1;
    for (let k = a + 1; k < b; k++) { const e = Math.abs((p[k][0] - x1) * dy - (p[k][1] - y1) * dx) / l; if (e > far) { far = e; at = k; } }
    if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return p.filter((_, k) => keep[k]);
}
export function pack(p: [number, number][]): number[] {
  const out: number[] = []; let x = 0, y = 0;
  p.forEach(([a, b]) => { const i = Math.round(a), j = Math.round(b); out.push(i - x, j - y); x = i; y = j; });
  return out;
}

export interface Sketch { ridges: Ridge[]; strokes: number[][]; water: [number, number, number][] }
export function sketch(g: Ground, eye: Eye, f: Frame, seed: number, pins: { az: number; el: number; d: number }[] = []): Sketch {
  const deg = f.fov / COLS, left = f.bearing - f.fov / 2, rays: Ray[] = [];
  for (let i = 0; i <= COLS; i++) rays.push(castRay(g, eye, left + i * deg));
  // Rays through the summits themselves, so a line passes exactly through each.
  const tracks = join(rays.map(crests), deg);
  const unit = across(f), low = f.top - SHEET_H / (unit * f.tall);

  const ridges: Ridge[] = [];
  for (const t of tracks) {
    if (t.pts.length < 5) continue;
    const mid = [...t.pts].sort((a, b) => a.d - b.d)[t.pts.length >> 1].d;
    const w = t.pts.reduce((s, c) => s + c.gap, 0) / t.pts.length;
    if (w < 0.06 && t.pts.length < 14) continue;
    if (t.pts.every((c) => c.el < low)) continue;
    const pts = t.pts.map((c): [number, number, number] => [c.i * deg, c.el, c.d]);
    for (const s of pins) {
      const x = turn(left, s.az), k = pts.findIndex((q) => q[0] >= x);
      if (k > 0 && pts[k][0] - pts[k - 1][0] <= deg * 2.5 && Math.abs(Math.log(pts[k][2] / s.d)) < 0.12 && Math.abs(pts[k][1] - s.el) < 0.12) pts.splice(k, 0, [x, s.el, s.d]);
    }
    const sheet = pts.map(([x, el]): [number, number] => [x * unit, (f.top - el) * unit * f.tall]);
    ridges.push({ km: +(mid / 1000).toFixed(2), w: +Math.min(1, w).toFixed(2), p: pack(thin(sheet, 0.8)) });
  }
  ridges.sort((a, b) => b.km - a.km);

  // The ground seen at a point of the sheet.
  const seenAt = (x: number, el: number): number => {
    const r = rays[Math.round(x / unit / deg)];
    if (!r || !r.el.length || el > r.el[r.el.length - 1] || el < r.el[0]) return NaN;
    let a = 0, b = r.el.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (r.el[m] <= el) a = m; else b = m; }
    return r.d[b] - r.d[a] > Math.max(70, r.d[a] * 0.012) ? NaN : r.d[a] + ((r.d[b] - r.d[a]) * (el - r.el[a])) / (r.el[b] - r.el[a] || 1);
  };
  const place = (x: number, d: number): LonLat => travel([eye.lon, eye.lat], left + x / unit, d);
  const slope = ([lon, lat]: LonLat): { e: number; n: number; z: number } => {
    const s = 45, dy = s / 111195, dx = dy / Math.cos((lat * Math.PI) / 180), z = g.height(lon, lat);
    return { e: (g.height(lon + dx, lat) - g.height(lon - dx, lat)) / (2 * s), n: (g.height(lon, lat + dy) - g.height(lon, lat - dy)) / (2 * s), z };
  };

  // Strokes. The light comes from the upper left of the sheet, as in most drawn panoramas.
  const rnd = random(seed), strokes: number[][] = [], water: [number, number, number][] = [];
  const light = ((f.bearing - 62) * Math.PI) / 180, lx = Math.sin(light) * 0.77, ly = Math.cos(light) * 0.77, lz = 0.64;
  const GX = 15, GY = 24;
  for (let y0 = 0; y0 < SHEET_H; y0 += GY) for (let x0 = 0; x0 < SHEET_W; x0 += GX) {
    const x = x0 + rnd() * GX, y = y0 + rnd() * GY, dice = rnd(), more = rnd();
    const d = seenAt(x, f.top - y / (unit * f.tall));
    if (d !== d || d > 45000) continue;
    const s = slope(place(x, d));
    if (!(s.z > 1)) continue;
    const steep = Math.hypot(s.e, s.n);
    if (steep < 0.2) continue;
    const lit = (-s.e * lx - s.n * ly + lz) / Math.sqrt(1 + steep * steep);
    const dark = Math.min(1, Math.max(0, (0.52 - lit) / 0.75)) * Math.min(1, steep * 1.5) + Math.max(0, steep - 0.9) * 0.18;
    // Even the darkest face keeps paper between its strokes.
    if (dice > Math.min(0.62, dark * 1.1)) continue;
    // Follow the water down the slope while it stays in sight.
    const pts: [number, number][] = [[x, y]];
    let at = place(x, d), near = d;
    const len = 26 + 55 * dark * (0.5 + more), stride = Math.max(12, (d / 57.3) * (9 / unit));
    for (let k = 0, run = 0; k < 14 && run < len; k++) {
      const q = slope(at), l = Math.hypot(q.e, q.n);
      if (!(l > 0.12) || !(q.z > 1)) break;
      const dy = (-q.n / l) * stride / 111195, dx = ((-q.e / l) * stride) / 111195 / Math.cos((at[1] * Math.PI) / 180);
      at = [at[0] + dx, at[1] + dy];
      const h = g.height(at[0], at[1]);
      near = distance([eye.lon, eye.lat], at);
      const el = lift(eye.h, h, near), X = turn(left, bearing([eye.lon, eye.lat], at)) * unit, Y = (f.top - el) * unit * f.tall;
      const there = seenAt(X, el - 0.004);
      if (!(Math.abs(there - near) < Math.max(60, near * 0.02))) break;
      const p = pts[pts.length - 1], go = Math.hypot(X - p[0], Y - p[1]);
      if (go > 60) break;
      run += go; pts.push([X, Y]);
    }
    if (pts.length > 1 && Math.hypot(pts[pts.length - 1][0] - x, pts[pts.length - 1][1] - y) > 9) strokes.push([+(d / 1000).toFixed(1), ...pack(thin(pts, 1))]);
  }
  // Water: short level dashes, close together far off and wider apart near.
  let y = 0;
  for (let k = 0; y < SHEET_H; k++) {
    y += 9 + rnd() * 5;
    for (let x = rnd() * 160; x < SHEET_W; ) {
      const run = 30 + rnd() * 190, el = f.top - y / (unit * f.tall);
      const wet = (u: number) => { const d = seenAt(u, el); return d === d && g.height(...place(u, d)) <= 0.5; };
      let a = x; while (a < x + run && !wet(a)) a += 6;
      let b = a; while (b < x + run && b < SHEET_W && wet(b)) b += 6;
      // Fewer dashes the further below the horizon, so the near water is quiet.
      if (b - a > 14 && rnd() < 0.42) water.push([Math.round(a), Math.round(y), Math.round(b - a)]);
      x += run + 40 + rnd() * 300;
    }
  }
  return { ridges, strokes, water };
}

/** The skyline all the way round, at `n` bearings: its angle, and whether anything unknown could stand above it. */
export function round(g: Ground, eye: Eye, n: number): { el: Float32Array; low: Float32Array; sure: Uint8Array } {
  const el = new Float32Array(n), low = new Float32Array(n), sure = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const az = (i * 360) / n, r = castRay(g, eye, az);
    el[i] = r.el.length ? r.el[r.el.length - 1] : -91; low[i] = r.el[0] ?? -91;
    sure[i] = r.edge === Infinity || el[i] > highestBeyond(g, eye, az, r.edge) ? 1 : 0;
  }
  return { el, low, sure };
}
