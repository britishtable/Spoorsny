/** The formulas scored side by side: hours for a row's ground, in the direction walked. */
import { profilePoints, totalAscentM, totalDescentM, totalDistanceM, type Point3 } from '../../src/lib/map/profile';
import { naismithS } from '../../src/lib/map/trip-progress';
import { cautiousS, roughness, walkS } from '../../src/lib/map/walking-time';
import type { Row } from './rows';

export type Formula = (row: Pick<Row, 'legs' | 'route'>) => number;

const legs = (of: (line: Point3[]) => number): Formula => (r) => r.legs.reduce((sum, line) => sum + of(line), 0);

/** An hour per 5 km and an hour per 600 m of climb. */
export const naismith = legs((line) => naismithS(totalDistanceM(line), totalAscentM(line) ?? 0) / 3600);

/** Tobler's hiking function over 30 m steps of the line, so the height model's noise is not slope. */
export const tobler = legs((line) => {
  const prof = profilePoints(line);
  const end = prof[prof.length - 1].distanceM;
  const n = Math.max(1, Math.ceil(end / 30));
  let i = 0;
  const at = (d: number) => {
    while (i < prof.length - 2 && prof[i + 1].distanceM < d) i++;
    const [a, b] = [prof[i], prof[i + 1]];
    return a.elevationM + ((b.elevationM - a.elevationM) * (d - a.distanceM)) / (b.distanceM - a.distanceM || 1);
  };
  let hours = 0;
  let z = at(0);
  for (let k = 1; k <= n; k++) {
    const next = at((end * k) / n);
    hours += end / n / 1000 / (6 * Math.exp(-3.5 * Math.abs((next - z) / (end / n) + 0.05)));
    z = next;
  }
  return hours;
});

const ground = (line: Point3[]) => ({
  distanceM: totalDistanceM(line),
  climbM: totalAscentM(line) ?? 0,
  descentM: totalDescentM(line) ?? 0
});

/** What the app shows (src/lib/map/walking-time.ts), and what it allows for turning back. */
export const spoorsny: Formula = (r) => legs((line) => walkS(ground(line), roughness(r.route)) / 3600)(r);
export const cautious: Formula = (r) => legs((line) => cautiousS(ground(line), roughness(r.route)) / 3600)(r);
