/**
 * What a drawn line says about the walk: how far, how much climbing, and the
 * shape of it.
 *
 * Everything here is derived from the geometry at read time. Elevation lives in
 * the third ordinate of each coordinate — GeoJSON positions are
 * [lon, lat, elevation] by spec — sampled once when the author saved the line.
 *
 * Pure arithmetic on purpose: every number a reader sees is asserted in tests
 * that need neither the DEM nor WebGL.
 */

import { haversineM, type Point } from './snap';

/** A drawn coordinate, with or without the elevation sampled at Save. */
export type Point3 = [number, number] | [number, number, number];

/**
 * Consecutive DEM readings wobble by a few metres on ground that is level:
 * the model is 1 arc-second, about 30 m, and the line is sampled far more
 * finely than that. Summing every rise turns a contour path into hundreds of
 * metres of ascent that nobody climbs, so a step has to clear this to count.
 */
export const ASCENT_THRESHOLD_M = 10;

const ground = (p: Point3): Point => [p[0], p[1]];

/** A drawn coordinate that carries the elevation sampled at Save. */
type Elevated = [number, number, number];

const isElevated = (p: Point3): p is Elevated => p.length === 3;

/**
 * Narrows a raw GeoJSON position — `number[]`, per the spec, with no upper
 * bound on its length — to the two- or three-ordinate shape this module
 * works in. A type predicate rather than a cast: fetched JSON is untyped at
 * the boundary, and a position with a fourth ordinate (GeoJSON allows one)
 * would silently pass an `as Point3[]`.
 */
export function isPoint3(p: number[]): p is Point3 {
  return p.length === 2 || p.length === 3;
}

export function cumulativeDistanceM(coords: Point3[]): number[] {
  const out: number[] = [];
  let running = 0;
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) running += haversineM(ground(coords[i - 1]), ground(coords[i]));
    out.push(running);
  }
  return out;
}

export function totalDistanceM(coords: Point3[]): number {
  const cumulative = cumulativeDistanceM(coords);
  return cumulative.length ? cumulative[cumulative.length - 1] : 0;
}

/**
 * Half the width of the dips a profile fills: 90 m in all, three 30 m DEM
 * cells.
 */
export const GROUND_WINDOW_M = 45;

/**
 * The most a dip is filled: the DEM's own noise. Consecutive readings of a
 * 1 arc-second model wobble by a few metres on ground that is level or climbs
 * steadily, and each wobble below its neighbours draws a notch and adds climb.
 *
 * Only that much, because by its shape alone a false dip cannot be told from a
 * real one. The deep holes a line reads on a steep side slope or the lip of a
 * cliff (Traverse of the Gods 58 m, the OSM Constantia Nek - Skeleton Gorge -
 * Woodhead route 39 m on its way down) are as steep and as narrow as a real
 * ravine crossing or a sharp nek, which a profile must keep: filling them
 * would cut 15-30 m of real climb from every such crossing. Those holes need
 * the DEM's slope across the line, read where the line is sampled, not here.
 */
export const GROUND_FILL_MAX_M = 5;

/** The most ground between two heights read while filling dips. */
const GROUND_STEP_M = 5;

/**
 * The line's heights with the DEM's noise taken out of its dips: a
 * morphological closing (the highest height within the window either side,
 * then the lowest of those), each point raised by at most GROUND_FILL_MAX_M.
 * Heights are read at every sampled point and at least every 5 m between them.
 * A steady climb and every summit come through exactly; a notch of a few
 * metres goes; a real dip loses at most GROUND_FILL_MAX_M of its depth. Past either end there is no ground, so
 * nothing there is higher and the ends are not raised to their neighbours.
 * Points without a height keep none; a line that covers no ground (heights on
 * their own) is left as it is.
 */
export function groundHeights(coords: Point3[]): Point3[] {
  const cumulative = cumulativeDistanceM(coords);
  const at: number[] = [];
  const z: number[] = [];
  coords.forEach((p, i) => {
    if (isElevated(p)) {
      at.push(cumulative[i]);
      z.push(p[2]);
    }
  });
  if (z.length < 3 || at[at.length - 1] - at[0] <= 0) return coords;

  // Every sampled height, and the line between them every GROUND_STEP_M.
  const pos: number[] = [];
  const val: number[] = [];
  const index: number[] = []; // where each sampled height sits in pos
  for (let j = 0; j < at.length; j++) {
    if (j > 0) {
      const span = at[j] - at[j - 1];
      const extra = Math.ceil(span / GROUND_STEP_M) - 1;
      for (let k = 1; k <= extra; k++) {
        const t = k / (extra + 1);
        pos.push(at[j - 1] + t * span);
        val.push(z[j - 1] + t * (z[j] - z[j - 1]));
      }
    }
    index.push(pos.length);
    pos.push(at[j]);
    val.push(z[j]);
  }
  const n = pos.length;
  const W = GROUND_WINDOW_M;
  const high = new Float64Array(n);
  for (let i = 0, lo = 0, hi = 0; i < n; i++) {
    while (pos[lo] < pos[i] - W) lo++;
    while (hi + 1 < n && pos[hi + 1] <= pos[i] + W) hi++;
    let v = -Infinity;
    for (let k = lo; k <= hi; k++) v = Math.max(v, val[k]);
    high[i] = v;
  }
  // The highest height from the start to each point, and from each point to the end: what the
  // window reads where it reaches past an end.
  const fromStart = new Float64Array(n);
  const toEnd = new Float64Array(n);
  for (let i = 0; i < n; i++) fromStart[i] = Math.max(val[i], i ? fromStart[i - 1] : -Infinity);
  for (let i = n - 1; i >= 0; i--) toEnd[i] = Math.max(val[i], i < n - 1 ? toEnd[i + 1] : -Infinity);
  const closed = (i: number): number => {
    let v = Infinity;
    for (let k = i; k >= 0 && pos[k] >= pos[i] - W; k--) v = Math.min(v, high[k]);
    for (let k = i + 1; k < n && pos[k] <= pos[i] + W; k++) v = Math.min(v, high[k]);
    if (pos[i] - W < pos[0]) v = Math.min(v, fromStart[i]);
    if (pos[i] + W > pos[n - 1]) v = Math.min(v, toEnd[i]);
    return v;
  };

  let j = 0;
  return coords.map((p) => {
    if (!isElevated(p)) return p;
    // Filling only ever raises a height, and never by more than the DEM's noise.
    const filled = Math.min(closed(index[j++]), p[2] + GROUND_FILL_MAX_M);
    return [p[0], p[1], Math.max(p[2], Math.round(filled * 10) / 10)];
  });
}

export function totalAscentM(coords: Point3[]): number | null {
  const elevated = groundHeights(coords).filter(isElevated);
  // A line that leaves the DEM's extent samples nothing for those points —
  // it's null only when NONE of them carry a height, not when some do.
  if (elevated.length === 0) return null;
  let ascent = 0;
  let reference = elevated[0][2];
  for (const point of elevated) {
    const here = point[2];
    // Measured against the last height we ACCEPTED, not the previous sample:
    // comparing neighbours would let a long gradual climb slip under the
    // threshold step by step and count as nothing at all.
    if (here - reference >= ASCENT_THRESHOLD_M) {
      ascent += here - reference;
      reference = here;
    } else if (here < reference) {
      reference = here;
    }
  }
  return ascent;
}

/** The same line, walked the other way. */
export function reverseCoords(coords: Point3[]): Point3[] {
  return [...coords].reverse();
}

/**
 * How much of the walk is downhill.
 *
 * DEFINED as the ascent of the reversed line rather than as a mirrored loop.
 * ASCENT_THRESHOLD_M gives totalAscentM hysteresis — it measures against the
 * last height it ACCEPTED — which makes it direction-dependent: a mirrored
 * loop disagrees with walking the line backwards on roughly a third of
 * profiles (67,743 of 200,000 random sequences when this was measured).
 *
 * The route page's reverse toggle shows the reader this line walked the other
 * way. If descent were anything other than what ascent reports on that walk,
 * flipping the toggle twice would not return the numbers they started with.
 */
export function totalDescentM(coords: Point3[]): number | null {
  return totalAscentM(reverseCoords(coords));
}

export function profilePoints(coords: Point3[]): { distanceM: number; elevationM: number }[] {
  const cumulative = cumulativeDistanceM(coords);
  const out: { distanceM: number; elevationM: number }[] = [];
  groundHeights(coords).forEach((point, i) => {
    if (isElevated(point)) out.push({ distanceM: cumulative[i], elevationM: point[2] });
  });
  return out;
}

/** A line walked in stretches, as one profile: the ground between two of them was not walked, so it is not counted. */
export function joinedProfile(stretches: Point3[][]): { points: { distanceM: number; elevationM: number }[]; totalM: number } {
  const points: { distanceM: number; elevationM: number }[] = [];
  let totalM = 0;
  for (const coords of stretches) {
    for (const p of profilePoints(coords)) points.push({ distanceM: totalM + p.distanceM, elevationM: p.elevationM });
    totalM += totalDistanceM(coords);
  }
  return { points, totalM };
}

/** A distance along the stretches drawn end to end, the ground between them in it, as one along joinedProfile. */
export function walkedAlongM(stretches: Point3[][], alongM: number | null): number | null {
  if (alongM === null) return null;
  let [whole, walked] = [0, 0];
  let last: Point3 | undefined;
  for (const coords of stretches) {
    if (!coords.length) continue;
    if (last) whole += haversineM(ground(last), ground(coords[0]));
    if (alongM <= whole) return walked;
    const lengthM = totalDistanceM(coords);
    if (alongM <= whole + lengthM) return walked + alongM - whole;
    whole += lengthM;
    walked += lengthM;
    last = coords[coords.length - 1];
  }
  return walked;
}

/** Height at a distance along the line, interpolated between profilePoints; null when there are none. */
export function elevationAt(points: { distanceM: number; elevationM: number }[], distanceM: number): number | null {
  if (!points.length) return null;
  const i = points.findIndex((p) => p.distanceM >= distanceM);
  if (i === 0) return points[0].elevationM;
  if (i === -1) return points[points.length - 1].elevationM;
  const a = points[i - 1];
  const b = points[i];
  const t = (distanceM - a.distanceM) / (b.distanceM - a.distanceM || 1);
  return a.elevationM + t * (b.elevationM - a.elevationM);
}

export function pointAtDistance(coords: Point3[], distanceM: number): Point {
  if (!coords.length) return [0, 0];
  const cumulative = cumulativeDistanceM(coords);
  if (distanceM <= 0) return ground(coords[0]);
  const last = cumulative[cumulative.length - 1];
  if (distanceM >= last) return ground(coords[coords.length - 1]);

  for (let i = 1; i < cumulative.length; i++) {
    if (cumulative[i] < distanceM) continue;
    const span = cumulative[i] - cumulative[i - 1];
    const t = span === 0 ? 0 : (distanceM - cumulative[i - 1]) / span;
    const a = ground(coords[i - 1]);
    const b = ground(coords[i]);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  return ground(coords[coords.length - 1]);
}

/** How much farther than the nearest projection a candidate leg may be and still be preferred for continuity. */
const CONTINUITY_SLACK_M = 25;

export type Located = { alongM: number; offM: number; point: [number, number] };

/**
 * Every segment's projection of `p`, each with its distance along the line and its true distance
 * off it. Each segment is projected in a local flat plane around `p` (metres east and north),
 * which is exact enough over the hundreds of metres a position cares about; the distance reported
 * is then a true haversine to the projected point. `alongM` uses cumulativeDistanceM, so it
 * agrees with the profile and stats, and at the last vertex equals totalDistanceM.
 */
function projectOnSegments(coords: Point3[], p: [number, number]): Located[] {
  const cumulative = cumulativeDistanceM(coords);
  const mPerLat = 111_320;
  const mPerLon = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  const out: Located[] = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = (coords[i][0] - p[0]) * mPerLon, ay = (coords[i][1] - p[1]) * mPerLat;
    const bx = (coords[i + 1][0] - p[0]) * mPerLon, by = (coords[i + 1][1] - p[1]) * mPerLat;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const point: [number, number] = [
      coords[i][0] + t * (coords[i + 1][0] - coords[i][0]),
      coords[i][1] + t * (coords[i + 1][1] - coords[i][1])
    ];
    const alongM = t === 1
      ? cumulative[i + 1]
      : cumulative[i] + t * (cumulative[i + 1] - cumulative[i]);
    out.push({ alongM, offM: haversineM(p, point), point });
  }
  return out;
}

/** A walker going back on themselves costs this many times a walker going on by the same distance. */
const BACKWARD_COST = 3;

/**
 * Where `p` sits along the line: distance done and distance off, or null for fewer than two points.
 *
 * The candidates are one per pass of the line: projections whose offM is a local minimum against
 * the neighbouring segments, no more than 25 m farther than the nearest. Among them, with
 * `prevAlongM` the cheapest wins, where going on from the last position costs the distance and
 * going back costs three times it, so GPS jitter at a hairpin cannot lock onto the other leg. With
 * no `prevAlongM` the smallest alongM wins, so a fix at the start of an out-and-back (whose end
 * coincides with it) reads as the start. A leg more than 25 m nearer still takes over.
 */
export function locateOnLine(
  coords: Point3[], p: [number, number], prevAlongM?: number | null
): Located | null {
  const cost = (alongM: number) =>
    prevAlongM == null
      ? alongM
      : alongM >= prevAlongM ? alongM - prevAlongM : BACKWARD_COST * (prevAlongM - alongM);
  let chosen: Located | null = null;
  for (const h of linePasses(coords, p)) if (!chosen || cost(h.alongM) < cost(chosen.alongM)) chosen = h;
  return chosen;
}

/**
 * The candidates locateOnLine chooses among, in order along the line: one projection of `p` per
 * pass of the line, each a local minimum of offM against its neighbouring segments and no more than
 * 25 m farther than the nearest. Empty for fewer than two points.
 */
export function linePasses(coords: Point3[], p: [number, number]): Located[] {
  if (coords.length < 2) return [];
  const hits = projectOnSegments(coords, p);
  let bestOff = Infinity;
  for (const h of hits) if (h.offM < bestOff) bestOff = h.offM;
  return hits.filter((h, i) =>
    h.offM <= bestOff + CONTINUITY_SLACK_M &&
    !(i > 0 && h.offM > hits[i - 1].offM) &&
    !(i < hits.length - 1 && h.offM >= hits[i + 1].offM)
  );
}

/** The nearest point on any segment of the line to `p`, with its distance in metres, or null for fewer than two points. */
export function nearestOnLine(
  coords: Point3[], p: [number, number]
): { point: [number, number]; distanceM: number } | null {
  if (coords.length < 2) return null;
  let best: Located | null = null;
  for (const h of projectOnSegments(coords, p)) if (!best || h.offM < best.offM) best = h;
  return best ? { point: best.point, distanceM: best.offM } : null;
}

/** "640 m" under a kilometre, "1.2 km" from there up. The one distance formatter for the app. */
export function formatDistance(m: number): string {
  if (!Number.isFinite(m)) return '—';
  m = Math.max(0, m);
  const rounded = Math.round(m);
  return rounded < 1000 ? `${rounded} m` : `${(m / 1000).toFixed(1)} km`;
}
