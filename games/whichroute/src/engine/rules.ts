/**
 * The rules of "Which route is this?", with no browser in them: what a set of four lines must be to
 * be fair, how hard it is, how an answer scores, and which round belongs to which day. The
 * generator and the page both use this file.
 */

/** A point of a route's line: longitude, latitude, metres walked from the start, metres above the sea. */
export type P = [lng: number, lat: number, along: number, z: number];

// ---- scoring ---------------------------------------------------------------------------------

export const CHOICES = 4;
/** Picks allowed on one profile: a second look is part of the fun. */
export const PICKS = 2;
export const QUESTIONS = 5;
const POINTS = [2, 1];
export const MAX_SCORE = QUESTIONS * POINTS[0];

/** Points for the picks made on one profile: two for the first pick, one for the second, none after. */
export function pointsFor(picks: number[], answer: number): number {
  const at = picks.indexOf(answer);
  return at < 0 || at >= PICKS ? 0 : POINTS[at];
}
export const isDone = (picks: number[], answer: number) => picks.includes(answer) || picks.length >= PICKS;

/** A few plain words for a finished round. Never a telling-off. */
export function verdict(score: number): string {
  if (score >= MAX_SCORE) return 'Every one, first time';
  if (score >= 8) return 'You read these hills well';
  if (score >= 5) return 'A good day out';
  if (score >= 2) return 'Some tricky ground today';
  return 'The mountains kept their secrets';
}

// ---- days ------------------------------------------------------------------------------------

/** Day one of the daily round. Days turn over at the player's own midnight. */
const EPOCH = Date.UTC(2026, 11, 30);
export function dayNumber(now = new Date()): number {
  return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - EPOCH) / 86400000) + 1;
}
/** Which of `n` rounds is a day's: in order, and round again after the last. Days before the first count back from the end. */
export const roundIndex = (day: number, n: number) => (((day - 1) % n) + n) % n;

/** Days in a row with a finished round, ending today, or yesterday while today's is still to play. */
export function streak(finished: (day: number) => boolean, today: number): number {
  let d = finished(today) ? today : today - 1, n = 0;
  while (finished(d)) { n++; d--; }
  return n;
}

// ---- practice --------------------------------------------------------------------------------

/**
 * The next question to practise: one not seen yet, in the order given (easy first), or once all
 * are seen the one seen longest ago. `seen` is oldest first.
 */
export function nextPractice(ids: string[], seen: string[]): string | undefined {
  const had = new Map(seen.map((id, i) => [id, i]));
  const fresh = ids.find((id) => !had.has(id));
  if (fresh) return fresh;
  return [...ids].sort((a, b) => had.get(a)! - had.get(b)!)[0];
}

// ---- lines and profiles ----------------------------------------------------------------------

const M_LAT = 111_195;
export type XY = [number, number];
/** Degrees to metres on a flat plane, exact enough over the few kilometres one question covers. */
export const plane = (lat0: number) => (p: { 0: number; 1: number }): XY => [p[0] * M_LAT * Math.cos((lat0 * Math.PI) / 180), p[1] * M_LAT];

export const lengthOf = (line: P[]) => line[line.length - 1][2];

/** Where a walker is after `m` metres: place and height, between the line's points. */
export function at(line: P[], m: number): P {
  if (m <= line[0][2]) return line[0];
  let lo = 0, hi = line.length - 1;
  if (m >= line[hi][2]) return line[hi];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (line[mid][2] <= m) lo = mid; else hi = mid; }
  const a = line[lo], b = line[hi], t = (m - a[2]) / (b[2] - a[2] || 1);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, m, a[3] + (b[3] - a[3]) * t];
}

export function heightRange(line: P[]): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const p of line) { if (p[3] < lo) lo = p[3]; if (p[3] > hi) hi = p[3]; }
  return [lo, hi];
}

function toSegment(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Two lines closer than this look like one on a phone. */
export const SAME_PATH_M = 60;
const STEP_M = 60;

const stations = (line: P[], to: (p: P) => XY) => {
  const n = Math.max(2, Math.ceil(lengthOf(line) / STEP_M));
  return Array.from({ length: n + 1 }, (_, i) => { const p = at(line, (i / n) * lengthOf(line)); return { xy: to(p), along: p[2] }; });
};

/** The share of `a` that runs along `b`. */
export function shareAlong(a: P[], b: P[]): number {
  const to = plane(a[0][1]), path = b.map(to), s = stations(a, to);
  const xs = path.map((p) => p[0]), ys = path.map((p) => p[1]);
  const w = Math.min(...xs) - SAME_PATH_M, e = Math.max(...xs) + SAME_PATH_M, south = Math.min(...ys) - SAME_PATH_M, north = Math.max(...ys) + SAME_PATH_M;
  let near = 0;
  for (const { xy } of s) if (xy[0] > w && xy[0] < e && xy[1] > south && xy[1] < north) for (let i = 1; i < path.length; i++) if (toSegment(xy, path[i - 1], path[i]) <= SAME_PATH_M) { near++; break; }
  return near / s.length;
}
/** How much two lines share: the larger of the two shares, so a short route inside a long one counts in full. */
export const overlap = (a: P[], b: P[]) => Math.max(shareAlong(a, b), shareAlong(b, a));

/**
 * The share of a line that goes back over itself. Such a line is drawn there and back, and the map
 * cannot show which part of the profile is which.
 */
export function retraced(line: P[]): number {
  const to = plane(line[0][1]), path = line.map(to), s = stations(line, to);
  const apartM = 400;
  let back = 0;
  for (const { xy, along } of s) {
    for (let i = 1; i < path.length; i++) {
      if (line[i][2] > along - apartM && line[i - 1][2] < along + apartM) continue;
      if (toSegment(xy, path[i - 1], path[i]) <= SAME_PATH_M / 2) { back++; break; }
    }
  }
  return back / s.length;
}

/**
 * How far apart two routes are to someone holding one's profile and looking at both on the map.
 * One is about the least a careful reader can tell. It adds up:
 *  - length: a third longer or shorter is one;
 *  - heights: how far the two profiles are from each other when stretched to the same width, as
 *    they are and with their starts level, against the height the profiles cover. A fifth is one.
 */
export function apart(a: P[], b: P[]): number {
  const N = 48, la = lengthOf(a), lb = lengthOf(b);
  let abs = 0, rel = 0;
  for (let i = 0; i <= N; i++) {
    const d = at(a, (i / N) * la)[3] - at(b, (i / N) * lb)[3];
    abs += d * d; rel += (d - (a[0][3] - b[0][3])) ** 2;
  }
  const rms = (Math.sqrt(abs / (N + 1)) + Math.sqrt(rel / (N + 1))) / 2;
  const [alo, ahi] = heightRange(a), [blo, bhi] = heightRange(b);
  const heights = rms / Math.max(40, 0.2 * Math.max(ahi - alo, bhi - blo));
  return Math.hypot(heights, Math.abs(Math.log(la / lb)) / Math.log(4 / 3));
}

// ---- is a set of four fair? ------------------------------------------------------------------

/** The room the four lines have on a small phone, between the header and the sheet. */
const ROOM: XY = [330, 290];
export const LIMITS = {
  /** Of either line, along the other. */
  overlap: 0.25,
  /** The answer against each of the others, by `apart`. */
  apart: 1.2,
  /** Between any two starts, on a small phone: the letters must not cover each other. */
  startsPx: 32,
  /** The smallest line, corner to corner. */
  linePx: 44,
  /** Metres to a pixel: any further out and the ground cannot be read. */
  scale: 44
};

/** Metres to a pixel when the four lines fill a small phone's map. */
export function scaleOf(lines: P[][]): number {
  const to = plane(lines[0][0][1]), pts = lines.flatMap((l) => l.map(to));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return Math.max((Math.max(...xs) - Math.min(...xs)) / ROOM[0], (Math.max(...ys) - Math.min(...ys)) / ROOM[1]);
}

/** What is unfair about a set, in words; empty when it is fair. `answer` is the index of the profile's line; `shared` lets the generator pass overlaps it has already measured. */
export function unfair(lines: P[][], answer: number, shared = overlap): string[] {
  const why: string[] = [], to = plane(lines[0][0][1]), scale = scaleOf(lines);
  if (lines.length !== CHOICES) why.push(`${lines.length} lines`);
  if (scale > LIMITS.scale) why.push('the lines are too far from each other');
  lines.forEach((l, i) => {
    const pts = l.map(to), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    if (Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / scale < LIMITS.linePx) why.push(`line ${i} is too small to read`);
    if (i !== answer && apart(lines[answer], l) < LIMITS.apart) why.push(`line ${i} has nearly the same profile`);
    for (let j = i + 1; j < lines.length; j++) {
      const a = to(l[0]), b = to(lines[j][0]);
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) / scale < LIMITS.startsPx) why.push(`lines ${i} and ${j} start in one place`);
      if (shared(l, lines[j]) > LIMITS.overlap) why.push(`lines ${i} and ${j} share their path`);
    }
  });
  return why;
}

/** How close the two nearest rivals come to the answer. Small is hard. */
export function closeness(lines: P[][], answer: number): number {
  const d = lines.flatMap((l, i) => (i === answer ? [] : [apart(lines[answer], l)])).sort((a, b) => a - b);
  return (d[0] * 2 + d[1]) / 3;
}
export const LEVELS = ['Easy', 'Fairly easy', 'Medium', 'Hard', 'Very hard'];
const EDGES = [4.2, 3.2, 2.4, 1.85];
/** One (easy) to five (hard). */
export const levelOf = (close: number) => { const i = EDGES.findIndex((e) => close >= e); return i < 0 ? 5 : i + 1; };

// ---- packing ---------------------------------------------------------------------------------

/** Lines are kept as whole numbers, each the step from the one before: 1e-5 of a degree and metres. */
export function pack(line: P[]): number[] {
  const out: number[] = [], last = [0, 0, 0, 0];
  for (const p of line) [p[0] * 1e5, p[1] * 1e5, p[2], p[3]].forEach((v, k) => { const r = Math.round(v); out.push(r - last[k]); last[k] = r; });
  return out;
}
export function unpack(n: number[]): P[] {
  const out: P[] = [], v = [0, 0, 0, 0];
  for (let i = 0; i < n.length; i += 4) { for (let k = 0; k < 4; k++) v[k] += n[i + k]; out.push([v[0] / 1e5, v[1] / 1e5, v[2], v[3]]); }
  return out;
}
