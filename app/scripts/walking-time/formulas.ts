/** The formulas scored side by side: hours for a row's ground, in the direction walked. */
import { profilePoints, totalAscentM, totalDescentM, totalDistanceM, type Point3 } from '../../src/lib/map/profile';
import { naismithS } from '../../src/lib/map/trip-progress';
import { cautiousS, roughness, typicalS, walkS } from '../../src/lib/map/walking-time';
import type { Row } from './rows';

export type Formula = (row: Pick<Row, 'legs' | 'route'>) => number;

const legs = (of: (line: Point3[]) => number): Formula => (r) => r.legs.reduce((sum, line) => sum + of(line), 0);

/** The line cut into even steps of about `stepM`, each with its rise. */
function steps(line: Point3[], stepM: number): { runM: number; riseM: number }[] {
  const prof = profilePoints(line);
  if (prof.length < 2) return [];
  const end = prof[prof.length - 1].distanceM;
  const n = Math.max(1, Math.ceil(end / stepM));
  let i = 0;
  const at = (d: number) => {
    while (i < prof.length - 2 && prof[i + 1].distanceM < d) i++;
    const [a, b] = [prof[i], prof[i + 1]];
    return a.elevationM + ((b.elevationM - a.elevationM) * (d - a.distanceM)) / (b.distanceM - a.distanceM || 1);
  };
  const out = [];
  let z = at(0);
  for (let k = 1; k <= n; k++) {
    const next = at((end * k) / n);
    out.push({ runM: end / n, riseM: next - z });
    z = next;
  }
  return out;
}

/** An hour per 5 km and an hour per 600 m of climb. */
export const naismith = legs((line) => naismithS(totalDistanceM(line), totalAscentM(line) ?? 0) / 3600);

/**
 * Naismith with Langmuir's corrections for the way down, read over 100 m steps: ten minutes less for each
 * 300 m down a slope of 5 to 12 degrees, ten more for each 300 m down a steeper one.
 */
export const langmuir = legs((line) => {
  let hours = naismithS(totalDistanceM(line), totalAscentM(line) ?? 0) / 3600;
  for (const { runM, riseM } of steps(line, 100)) {
    const down = (Math.atan2(-riseM, runM) * 180) / Math.PI;
    if (down >= 5) hours += ((down <= 12 ? 1 : -1) * riseM) / 300 / 6;
  }
  return hours;
});

/** Tobler's hiking function over 30 m steps of the line, so the height model's noise is not slope. */
export const tobler = legs((line) =>
  steps(line, 30).reduce((h, { runM, riseM }) => h + runM / 1000 / (6 * Math.exp(-3.5 * Math.abs(riseM / runM + 0.05))), 0)
);

export const ground = (line: Point3[]) => ({
  distanceM: totalDistanceM(line),
  climbM: totalAscentM(line) ?? 0,
  descentM: totalDescentM(line) ?? 0
});

/** src/lib/map/walking-time.ts: what the app shows, what it allows on the way, and for turning back. */
export const typical: Formula = (r) => legs((line) => typicalS(ground(line), roughness(r.route)) / 3600)(r);
export const spoorsny: Formula = (r) => legs((line) => walkS(ground(line), roughness(r.route)) / 3600)(r);
export const cautious: Formula = (r) => legs((line) => cautiousS(ground(line), roughness(r.route)) / 3600)(r);
