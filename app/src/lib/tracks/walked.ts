/**
 * What a walk recorded by a GPS comes to: how far, how much climb, how long moving, and the height
 * along it. A phone's fixes wander, its heights most of all, so nothing here is summed from fix to fix.
 *
 * A stretch without times is a drawn line, not a recording: it is measured as drawn (map/profile.ts).
 */
import { totalAscentM, totalDistanceM, type Point3 } from '../map/profile';
import { haversineM } from '../map/snap';
import type { TrackPt } from './gpx';

/** Slower than this along the path walked, for STOP_MIN_S or more, is a stop. m/s. */
export const STOP_SPEED_MS = 0.2;
export const STOP_MIN_S = 120;
/** Fixes further than this from the middle of a stop: a crawl, that covers ground. */
const STOP_REACH_M = 36;
/** The clock a stretch is read by to find its stops. */
const TICK_S = 5;
/** Further than a standing phone's fixes mostly wander. */
const HOP_M = 15;
/** Averaged over this many ticks either side, fixes slower than this are drifting about one place. */
const DRIFT_HALF_TICKS = 8;
const DRIFT_SPEED_MS = 0.15;
const MAX_TICKS = 50_000;
/** Fixes this close in time are averaged. Few of the recorder's are: it keeps one every RECORD_STEP_M. */
const FIX_HALF_MS = 5_000;

/** Heights are read as the middle one of every so many metres. */
const BIN_M = 10;
/** A height this far from the middle one of its neighbourhood is a jump no walker made. */
const JUMP_HALF_M = 60;
const JUMP_GPS_M = 20;
const JUMP_MAP_M = 40;
/** Ground either side a height is fitted to. The map's heights need less. */
const FIT_GPS_M = 120;
const FIT_MAP_M = 45;
/** With fewer heights about it than this, a height stands as it is: nothing says it is wrong. */
const FEW = 4;
/** A rise or fall smaller than this is wander, not climb: a phone's own heights still wander more once cleaned. */
const SWING_M = 10;
const SWING_GPS_M = 15;

export interface Stretch {
  /** The line walked: a stop is its first point and its last. Heights cleaned, absent where the stretch has none. */
  line: Point3[];
  distanceM: number;
  ascentM: number | null;
  /** Null with no times. */
  movingS: number | null;
  /** The cleaned height at each point given, in order; null at one that came with none. */
  heights: (number | null)[];
}

const metres = (a: readonly [number, number], b: readonly [number, number]) => haversineM([a[0], a[1]], [b[0], b[1]]);

/**
 * The climb of a run of heights: every rise from a low to the next high of `swingM` or more. A fall
 * ends a rise only once it is that big itself, so wander on the way up is not climbed twice.
 */
export function climbOf(heights: number[], swingM = SWING_M): number {
  if (!heights.length) return 0;
  let up = 0;
  let low = heights[0];
  let high = heights[0];
  let way: 'up' | 'down' | null = null;
  for (const h of heights) {
    if (way !== 'up') {
      low = Math.min(low, h);
      if (h - low >= swingM) [way, high] = ['up', h];
      else if (way === null) {
        high = Math.max(high, h);
        if (high - h >= swingM) [way, low] = ['down', h];
      }
    } else {
      high = Math.max(high, h);
      if (high - h >= swingM) {
        up += high - low;
        [way, low] = ['down', h];
      }
    }
  }
  return way === 'up' ? up + high - low : up;
}

const middle = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The height along a stretch, from noisy ones: `at[i]` metres along it, `z[i]` high. */
function heightAlong(at: number[], z: number[], jumpM: number, fitM: number): (d: number) => number {
  const bins: { d: number; z: number }[] = [];
  for (let i = 0; i < at.length; ) {
    const bin = Math.floor(at[i] / BIN_M);
    const from = i;
    while (i < at.length && Math.floor(at[i] / BIN_M) === bin) i++;
    bins.push({ d: (at[from] + at[i - 1]) / 2, z: middle(z.slice(from, i)) });
  }
  const near = (half: number, use: (i: number, lo: number, hi: number) => number): number[] => {
    let [lo, hi] = [0, 0];
    return bins.map((b, i) => {
      while (bins[lo].d < b.d - half) lo++;
      while (hi + 1 < bins.length && bins[hi + 1].d <= b.d + half) hi++;
      return use(i, lo, hi);
    });
  };
  const steady = near(JUMP_HALF_M, (i, lo, hi) => {
    if (hi - lo + 1 < FEW) return bins[i].z;
    const m = middle(bins.slice(lo, hi + 1).map((b) => b.z));
    return Math.abs(bins[i].z - m) > jumpM ? m : bins[i].z;
  });
  // A line fitted round each, nearer heights counting more: unlike a plain average it leaves a slope as it is, to its very end.
  const fitted = near(fitM, (i, lo, hi) => {
    if (hi - lo + 1 < FEW) return steady[i];
    let [w, wx, wy, wxx, wxy] = [0, 0, 0, 0, 0];
    for (let k = lo; k <= hi; k++) {
      const x = bins[k].d - bins[i].d;
      const c = 1 - Math.abs(x) / (fitM + 1);
      w += c; wx += c * x; wy += c * steady[k]; wxx += c * x * x; wxy += c * x * steady[k];
    }
    const det = w * wxx - wx * wx;
    return det > 1e-6 ? (wxx * wy - wx * wxy) / det : wy / w;
  });
  return (d) => {
    let [lo, hi] = [0, bins.length - 1];
    if (d <= bins[0].d) return fitted[0];
    if (d >= bins[hi].d) return fitted[hi];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (bins[mid].d <= d) lo = mid;
      else hi = mid;
    }
    return fitted[lo] + ((d - bins[lo].d) / (bins[hi].d - bins[lo].d)) * (fitted[hi] - fitted[lo]);
  };
}

/**
 * The stops of a stretch, as [from, to] in ms: two minutes or more in which the hiker got nowhere much
 * along the path walked. The speed is that along the path, not from where the two minutes began, so
 * climbing tight zigzags is walking. It is read from steps of HOP_M or more, which a standing phone's
 * fixes seldom wander; fixes that jump about faster than that still average out to nowhere (DRIFT_*).
 */
function stopsOf(pts: [number, number][], ms: number[]): [number, number][] {
  const span = ms[ms.length - 1] - ms[0];
  if (span < STOP_MIN_S * 1000) return [];
  const tick = Math.max(TICK_S * 1000, span / MAX_TICKS);
  const n = Math.floor(span / tick) + 1;
  const kLon = 111_320 * Math.cos((pts[0][1] * Math.PI) / 180);
  const flat = pts.map((p): [number, number] => [(p[0] - pts[0][0]) * kLon, (p[1] - pts[0][1]) * 111_320]);

  // Metres walked by each tick, read from the hops.
  const hops = [0];
  for (let i = 1; i < flat.length; i++) {
    const h = flat[hops[hops.length - 1]];
    if (i === flat.length - 1 || Math.hypot(flat[i][0] - h[0], flat[i][1] - h[1]) >= HOP_M) hops.push(i);
  }
  const hopM = new Float64Array(n);
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0, j = 0, h = 0, m = 0; i < n; i++) {
    const t = ms[0] + i * tick;
    const step = (k: number) => Math.hypot(flat[hops[k + 1]][0] - flat[hops[k]][0], flat[hops[k + 1]][1] - flat[hops[k]][1]);
    while (h + 2 < hops.length && ms[hops[h + 1]] <= t) m += step(h++);
    const [h0, h1] = [ms[hops[h]], ms[hops[h + 1]]];
    hopM[i] = m + (h1 > h0 ? Math.min(1, (t - h0) / (h1 - h0)) * step(h) : 0);
    while (j + 2 < ms.length && ms[j + 1] <= t) j++;
    const f = ms[j + 1] > ms[j] ? Math.min(1, (t - ms[j]) / (ms[j + 1] - ms[j])) : 0;
    x[i] = flat[j][0] + f * (flat[j + 1][0] - flat[j][0]);
    y[i] = flat[j][1] + f * (flat[j + 1][1] - flat[j][1]);
  }
  const smooth = (v: Float64Array) => {
    const sum = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + v[i];
    return v.map((_, i) => {
      const k = Math.min(DRIFT_HALF_TICKS, i, n - 1 - i);
      return (sum[i + k + 1] - sum[i - k]) / (2 * k + 1);
    });
  };
  const [sx, sy] = [smooth(x), smooth(y)];
  const w = Math.max(1, Math.ceil((STOP_MIN_S * 1000) / tick));
  const still = new Uint8Array(n - 1);
  const mark = (stepM: (i: number) => number, speed: number) => {
    const slowM = (speed * tick) / 1000;
    let sum = 0;
    for (let i = 0; i < n - 1; i++) {
      sum += stepM(i);
      if (i >= w) sum -= stepM(i - w);
      if (i < w - 1 || sum >= slowM * w) continue;
      let [a, b] = [i - w + 1, i];
      // The two minutes reach into the walking either side of a stop.
      while (a < b && stepM(a) >= slowM) a++;
      while (b > a && stepM(b) >= slowM) b--;
      still.fill(1, a, b + 1);
    }
  };
  mark((i) => hopM[i + 1] - hopM[i], STOP_SPEED_MS);
  mark((i) => Math.hypot(sx[i + 1] - sx[i], sy[i + 1] - sy[i]), DRIFT_SPEED_MS);
  const out: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    if (!still[i]) continue;
    const a = i;
    while (i + 1 < n - 1 && still[i + 1]) i++;
    if ((i + 1 - a) * tick >= STOP_MIN_S * 1000) out.push([ms[0] + a * tick, i + 1 === n - 1 ? ms[ms.length - 1] : ms[0] + (i + 1) * tick]);
  }
  return out;
}

const mean = (pts: [number, number][]): [number, number] => {
  let [x, y] = [0, 0];
  for (const p of pts) [x, y] = [x + p[0], y + p[1]];
  return [x / pts.length, y / pts.length];
};

/** The points with fixes close in time averaged; the first and last stay where they are. */
function averaged(pts: [number, number][], ms: number[]): [number, number][] {
  let [lo, hi] = [0, 0];
  const last = ms.length - 1;
  return pts.map((p, i) => {
    const half = Math.min(FIX_HALF_MS, ms[i] - ms[0], ms[last] - ms[i]);
    while (ms[lo] < ms[i] - FIX_HALF_MS) lo++;
    while (hi < last && ms[hi + 1] <= ms[i] + FIX_HALF_MS) hi++;
    if (half <= 0 || lo === hi) return p;
    let [a, b] = [lo, hi];
    while (ms[a] < ms[i] - half) a++;
    while (ms[b] > ms[i] + half) b--;
    return mean(pts.slice(a, b + 1));
  });
}

/** Seconds moving in a stretch only some of whose points have times: read from those. */
function timedS(segment: TrackPt[]): number | null {
  const timed = segment.filter((p) => p[3] !== null);
  return timed.length === 0 ? null : timed.length < 2 ? 0 : walkedStretch(timed).movingS;
}

/** One stretch of a track, measured. `map` is the map's height under each point: read before the GPS's own. */
export function walkedStretch(segment: TrackPt[], map?: (number | null)[]): Stretch {
  const ownHeights = segment.map((p) => p[2]);
  if (segment.length < 2 || segment.some((p) => p[3] === null)) {
    const heights = ownHeights.map((h, i) => map?.[i] ?? h);
    const line = segment.map((p, i): Point3 => (heights[i] === null ? [p[0], p[1]] : [p[0], p[1], heights[i]!]));
    return { line, distanceM: totalDistanceM(line), ascentM: totalAscentM(line), movingS: timedS(segment), heights };
  }
  // A clock that steps back stands still.
  let latest = -Infinity;
  const ms = segment.map((p) => (latest = Math.max(latest, p[3]!)));
  const raw = segment.map((p): [number, number] => [p[0], p[1]]);
  const stops = stopsOf(raw, ms);
  const pts = averaged(raw, ms);

  // Metres along the walk at each point.
  const line: Point3[] = [];
  const lineAt: number[] = [];
  const at: number[] = [];
  let d = 0;
  const go = (p: [number, number]) => {
    const prev = line[line.length - 1];
    if (prev) d += metres([prev[0], prev[1]], p);
    line.push([p[0], p[1]]);
    lineAt.push(d);
  };
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    while (s < stops.length && stops[s][1] < ms[i]) s++;
    if (s === stops.length || ms[i] < stops[s][0]) {
      go(pts[i]);
      at.push(d);
      continue;
    }
    // In a stop only the ground from its first point to its last counts, not the wander between; in a
    // crawl that covers ground, that of each two minutes.
    let end = i;
    while (end + 1 < pts.length && ms[end + 1] <= stops[s][1]) end++;
    const all = raw.slice(i, end + 1);
    const centre = mean(all);
    const crawl = all.some((p) => metres(p, centre) > STOP_REACH_M);
    while (i <= end) {
      let j = i;
      while (j < end && (!crawl || ms[j + 1] - ms[i] < STOP_MIN_S * 1000)) j++;
      go(pts[i]);
      for (; i < j; i++) at.push(d);
      if (at.length === i) {
        if (metres(pts[i], [line[line.length - 1][0], line[line.length - 1][1]]) > 0) go(pts[i]);
        at.push(d);
        i++;
      }
    }
    i = end;
  }

  const byMap = !!map && map.filter((h) => h !== null).length * 2 >= segment.length;
  // Past the edge of the map's ground the phone's own height stands.
  const from = ownHeights.map((h, i) => (byMap ? map![i] ?? h : h));
  const known = from.flatMap((h, i) => (h === null ? [] : [i]));
  const stoppedMs = stops.reduce((sum, [a, b]) => sum + b - a, 0);
  const movingS = (ms[ms.length - 1] - ms[0] - stoppedMs) / 1000;
  if (!known.length) return { line, distanceM: d, ascentM: null, movingS, heights: from.map(() => null) };
  const height = heightAlong(
    known.map((i) => at[i]), known.map((i) => from[i]!), byMap ? JUMP_MAP_M : JUMP_GPS_M, byMap ? FIT_MAP_M : FIT_GPS_M
  );
  const lineZ = lineAt.map((m) => Math.round(height(m) * 10) / 10);
  return {
    line: line.map((p, i): Point3 => [p[0], p[1], lineZ[i]]),
    distanceM: d,
    ascentM: climbOf(lineZ, byMap ? SWING_M : SWING_GPS_M),
    movingS,
    heights: at.map((m, i) => (from[i] === null ? null : Math.round(height(m) * 10) / 10))
  };
}

export interface Walked {
  stretches: Stretch[];
  distanceM: number;
  /** Null with no heights. */
  ascentM: number | null;
  /** Null with no times. A pause between two stretches is not in it. */
  movingS: number | null;
}

/** A whole track, measured stretch by stretch: the ground and the climb across a pause are not known. */
export function walkedTrack(segments: TrackPt[][], mapHeights?: (number | null)[][]): Walked {
  const stretches = segments.map((s, i) => walkedStretch(s, mapHeights?.[i]));
  const sum = (all: (number | null)[]) => {
    const known = all.filter((v) => v !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) : null;
  };
  return {
    stretches,
    distanceM: stretches.reduce((m, s) => m + s.distanceM, 0),
    ascentM: sum(stretches.map((s) => s.ascentM)),
    movingS: sum(stretches.map((s) => s.movingS))
  };
}
