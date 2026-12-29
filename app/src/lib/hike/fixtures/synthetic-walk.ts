/**
 * A made-up day out whose truth is known: about 8 km, up a hill by zigzags and down the far side by a
 * plain path, about 1,000 m of climb, as a phone would record it. A fix a second, each wandering a few
 * metres as real ones do (slowly, not afresh each second), heights by 15 m or so with a jump of 60 m now
 * and then, a ten-minute stop, and the recorder paused for a quarter of an hour.
 */
import { haversineM } from '../../map/snap';
import type { TrackPt } from '../../tracks/gpx';

const LON = 19.32;
const LAT = -33.48;
const PER_DEG = 111_195;
const KX = PER_DEG * Math.cos((LAT * Math.PI) / 180);
export const T0 = Date.UTC(2026, 11, 28, 6, 0, 0);

export const STOP_S = 600;
export const PAUSE_S = 900;

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The path: [east, north, height] corners in metres. */
function corners(): [number, number, number][] {
  const out: [number, number, number][] = [[0, 0, 200], [0, 900, 260]];
  // 936 m up in 78 zigzags of 45 m.
  for (let i = 1; i <= 78; i++) out.push([i % 2 ? 44 : 0, 900 + i * 10, 260 + i * 12]);
  out.push([0, 1900, 1200], [900, 2400, 1100], [1500, 1900, 700], [1300, 700, 350], [900, 200, 230]);
  return out;
}

export interface SyntheticWalk {
  segments: TrackPt[][];
  truth: { distanceM: number; ascentM: number; elapsedS: number; movingS: number };
  /** The ground's height under each point. */
  ground: number[][];
  /** The path walked, as a route's line is drawn: [lon, lat, height]. */
  path: [number, number, number][];
  startedAt: number;
  finishedAt: number;
}

export function syntheticWalk({ seed = 1, posM = 5, altM = 15, spikes = true } = {}): SyntheticWalk {
  const rand = random(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  /** Noise of size `m` that takes about `tauS` to change its mind, smoothly, with a little afresh each second. */
  const wander = (m: number, tauS: number, fresh: number) => {
    const [k, soft] = [Math.exp(-1 / tauS), 1 / 10];
    const whole = m * Math.sqrt((1 + tauS * soft) / (tauS * soft));
    let v = normal() * m;
    let out = v;
    return () => {
      v = k * v + Math.sqrt(1 - k * k) * whole * normal();
      out += soft * (v - out);
      return out + normal() * fresh;
    };
  };
  const [ex, ny, az] = [wander(posM, 60, 0.3), wander(posM, 60, 0.3), wander(altM, 40, 3)];

  const path = corners();
  const segments: TrackPt[][] = [[]];
  const ground: number[][] = [[]];
  let [t, distanceM, ascentM, movingS, spike] = [T0, 0, 0, 0, 0];
  const fix = (e: number, n: number, z: number) => {
    if (spikes && spike === 0 && rand() < 1 / 400) spike = 1 + Math.floor(rand() * 6);
    const jump = spike > 0 ? 60 * (spike-- % 2 ? 1 : -1) : 0;
    segments.at(-1)!.push([LON + (e + ex()) / KX, LAT + (n + ny()) / PER_DEG, z + az() + jump, t]);
    ground.at(-1)!.push(z);
  };
  fix(...path[0]);
  let [stopped, paused] = [false, false];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const leg = haversineM([LON + a[0] / KX, LAT + a[1] / PER_DEG], [LON + b[0] / KX, LAT + b[1] / PER_DEG]);
    const speed = b[2] - a[2] > leg * 0.15 ? 0.6 : 1.3;
    const secs = Math.max(1, Math.round(leg / speed));
    distanceM += leg;
    ascentM += Math.max(0, b[2] - a[2]);
    movingS += secs;
    for (let s = 1; s <= secs; s++) {
      t += 1000;
      const f = s / secs;
      fix(a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2]));
    }
    if (!stopped && b[2] >= 700) {
      stopped = true;
      for (let s = 0; s < STOP_S; s++) { t += 1000; fix(...b); }
    }
    if (!paused && b[2] === 1200 && b[1] === 1900) {
      // Paused at the top, and on again from the same place.
      paused = true;
      t += PAUSE_S * 1000;
      segments.push([]);
      ground.push([]);
      fix(...b);
    }
  }
  const line = path.map(([e, n, z]): [number, number, number] => [LON + e / KX, LAT + n / PER_DEG, z]);
  return { segments, ground, path: line, truth: { distanceM, ascentM, elapsedS: (t - T0) / 1000, movingS }, startedAt: T0, finishedAt: t };
}
