/**
 * What can be seen from where. Angles are in degrees, distances and heights in metres.
 *
 * The earth's curve hides far ground and the air bends light a little over it. The usual way to
 * put both in one number is to let light run straight over a slightly bigger earth: with a
 * refraction coefficient of 0.13 (surveyors' daytime figure) its radius is R / (1 - 0.13).
 */
export const EARTH = 6371008.8;
export const REFRACTION = 0.13;
export const BENT = EARTH / (1 - REFRACTION);
/** Eye above the ground the walker stands on. */
export const EYE = 1.7;

const RAD = Math.PI / 180;
export type LonLat = [number, number];

/** Ground heights. NaN where nothing is known: never 0, which would be sea. */
export interface Ground {
  height(lon: number, lat: number): number;
  /** The highest the ground could be where its height is not known. */
  ceiling(lon: number, lat: number): number;
  /** No ground within SKIP metres of here is higher than this. Infinity where that is not known. Only for speed. */
  bound?(lon: number, lat: number): number;
}
export const SKIP = 350;
export interface Eye { lon: number; lat: number; /** Eye height above the sea. */ h: number }

export function distance([lo1, la1]: LonLat, [lo2, la2]: LonLat): number {
  const a = Math.sin(((la2 - la1) * RAD) / 2) ** 2 + Math.cos(la1 * RAD) * Math.cos(la2 * RAD) * Math.sin(((lo2 - lo1) * RAD) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}
/** Compass bearing from the first place to the second, 0 to 360. */
export function bearing([lo1, la1]: LonLat, [lo2, la2]: LonLat): number {
  const d = (lo2 - lo1) * RAD, p1 = la1 * RAD, p2 = la2 * RAD;
  return (Math.atan2(Math.sin(d) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(d)) / RAD + 360) % 360;
}
export function travel([lon, lat]: LonLat, az: number, d: number): LonLat {
  const c = d / EARTH, p = lat * RAD, t = az * RAD;
  const la = Math.asin(Math.sin(p) * Math.cos(c) + Math.cos(p) * Math.sin(c) * Math.cos(t));
  return [lon + Math.atan2(Math.sin(t) * Math.sin(c) * Math.cos(p), Math.cos(c) - Math.sin(p) * Math.sin(la)) / RAD, la / RAD];
}
/** The smallest turn from one bearing to another, -180 to 180. */
export const turn = (from: number, to: number) => ((to - from + 540) % 360) - 180;

/** How far above level (or below, if negative) a point at height h and distance d looks. */
export function lift(eye: number, h: number, d: number): number {
  const c = d / BENT;
  return Math.atan2((BENT + h) * Math.cos(c) - (BENT + eye), (BENT + h) * Math.sin(c)) / RAD;
}
/** The height a point at distance d must have to look `el` above level: the line of sight's own height. */
export function sightHeight(eye: number, el: number, d: number): number {
  const c = d / BENT, e = el * RAD;
  return ((BENT + eye) * Math.cos(e)) / Math.cos(e + c) - BENT;
}

/** Ground sampled outward along one bearing. */
export interface Ray {
  /** Only the samples that can be seen, nearest first: each looks higher than all before it. */
  d: number[]; el: number[]; h: number[];
  /** Where known ground ends, or Infinity if the ray ran its full length. */
  edge: number;
}
const LEG = 2000;
export const REACH = 160000;
/** Samples nearer than this are the ground at the walker's own feet. */
export const NEAR = 45;
const step = (d: number) => (d < 4000 ? 15 : d < 20000 ? 25 : 40);

export function castRay(g: Ground, eye: Eye, az: number, reach = REACH, near = NEAR): Ray {
  const ray: Ray = { d: [], el: [], h: [], edge: Infinity };
  let top = -91, from: LonLat = [eye.lon, eye.lat], to = from, leg0 = 0, leg1 = 0;
  let sea = false;
  for (let d = near, k = 0; d <= reach; d += sea ? Math.max(step(d), d * 0.008) : step(d), k++) {
    while (d > leg1) { from = to; leg0 = leg1; leg1 += LEG; to = travel([eye.lon, eye.lat], az, leg1); }
    const t = (d - leg0) / (leg1 - leg0);
    const lon = from[0] + (to[0] - from[0]) * t, lat = from[1] + (to[1] - from[1]) * t;
    // Ground too low to be seen is stepped over in one go.
    if (g.bound && k % 4 === 0) {
      let far = d;
      const m = g.bound(lon, lat);
      sea = m === 0; // Level water needs few samples.
      if (Math.atan((m - eye.h) / (m > eye.h ? d : d + SKIP) - d / (2 * BENT)) / RAD < top - 0.01) far = d + SKIP;
      if (far > d) { d = far - step(d); k--; continue; }
    }
    const h = g.height(lon, lat);
    if (h !== h) { ray.edge = d; break; }
    // The cheap form of lift(), good to a thousandth of a degree, decides most samples.
    if (Math.atan((h - eye.h) / d - d / (2 * BENT)) / RAD < top - 0.01) continue;
    const el = lift(eye.h, h, d);
    if (el > top) { top = el; ray.d.push(d); ray.el.push(el); ray.h.push(h); }
  }
  return ray;
}

/**
 * The highest anything past the edge of the known ground could look along this bearing. If the
 * known skyline stands above this, nothing out there can be missing from it.
 */
export function highestBeyond(g: Ground, eye: Eye, az: number, edge: number): number {
  if (edge === Infinity) return -91;
  let top = -91;
  for (let d = edge; d <= 250000; d += 1000) {
    const [lon, lat] = travel([eye.lon, eye.lat], az, d);
    const h = g.height(lon, lat);
    const el = lift(eye.h, h === h ? h : g.ceiling(lon, lat), d);
    if (el > top) top = el;
  }
  // Ground known again past a gap counts at its own height, and a sample a kilometre can miss a top.
  return top + 0.05;
}

export interface Sighting {
  az: number; d: number; el: number;
  /** Nothing stands in front of the summit. */
  seen: boolean;
  /**
   * Metres by which the line of sight clears the ground on the way, not counting the summit's own
   * last 200 m. Within 400 m of the walker it is scaled up, since ground so near shares any error
   * in the height they stand at.
   */
  clear: number;
  /** The ground behind it drops out of sight, so the summit is on a line of the drawing. */
  crest: boolean;
}
/** Looks straight at one summit. */
export function sight(g: Ground, eye: Eye, at: LonLat, h: number): Sighting {
  const from: LonLat = [eye.lon, eye.lat];
  const d = distance(from, at), az = bearing(from, at), el = lift(eye.h, h, d);
  let top = -91, clear = Infinity, crest = true;
  for (let s = NEAR; s < d - 20; s += Math.min(15, step(s))) {
    const [lon, lat] = travel(from, az, s);
    const z = g.height(lon, lat);
    if (z !== z) return { az, d, el, seen: false, clear: -Infinity, crest: false };
    top = Math.max(top, lift(eye.h, z, s));
    if (top > el) return { az, d, el, seen: false, clear: -Infinity, crest: false };
    if (s < d - 200) clear = Math.min(clear, (sightHeight(eye.h, el, s) - z) * Math.max(1, 400 / s));
  }
  for (let s = d + 45; s < d + 150; s += 15) {
    const [lon, lat] = travel(from, az, s);
    if (lift(eye.h, g.height(lon, lat), s) > el) crest = false;
  }
  return { az, d, el, seen: top <= el, clear, crest };
}

/**
 * The same question answered another way, as a check on the first: both ends and every point
 * between are put in space as x, y, z over the bigger earth, and the straight line between the
 * ends is compared with the ground under it.
 */
export function clearLine(g: Ground, eye: Eye, at: LonLat, h: number): boolean {
  const total = distance([eye.lon, eye.lat], at), az = bearing([eye.lon, eye.lat], at);
  const c = total / BENT;
  const a = [0, BENT + eye.h], b = [(BENT + h) * Math.sin(c), (BENT + h) * Math.cos(c)];
  const n = Math.ceil(total / 12);
  for (let i = 1; i < n; i++) {
    const x = a[0] + ((b[0] - a[0]) * i) / n, y = a[1] + ((b[1] - a[1]) * i) / n;
    const s = Math.atan2(x, y) * BENT;
    if (s < NEAR || s > total - 20) continue;
    const [lon, lat] = travel([eye.lon, eye.lat], az, s);
    if (!(g.height(lon, lat) <= Math.hypot(x, y) - BENT + 0.01)) return false;
  }
  return true;
}
