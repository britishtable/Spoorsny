/**
 * Fits the walking-time model to the training routes, never the held-out ones, and prints what
 * walking-time.ts rounds from:
 *
 *   npm run build:data && npx tsx --tsconfig tsconfig.scripts.json scripts/walking-time/fit.ts
 *
 * Three numbers: hours a level km, hours per 100 m of climb on grade 0 (a way down counts half),
 * and how much slower each grade makes the climbing. Chosen by the smallest average miss as a share
 * of the true time. A way down the guide says "depends on the route" counts for a third of a row.
 * The cross-validated scores fit the model again without each route in turn and score that route.
 */
import { totalAscentM, totalDescentM, totalDistanceM } from '../../src/lib/map/profile';
import { roughness } from '../../src/lib/map/walking-time';
import type { Row } from './rows';
import { tables, training } from './score';

type Params = [flat: number, up: number, grade: number];
/** What the fitted middle is lengthened by, so that the estimate errs long: LATE in the write-up. */
const LATE = 1.2;
const UNGRADED_AS = 2;

const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
const FLAT = range(0.2, 0.45, 0.01);
const UP = range(0.08, 0.3, 0.01);
const GRADE = range(0, 0.4, 0.025);

const rows = training().map((row) => {
  const sum = (of: (l: Row['legs'][number]) => number | null) => row.legs.reduce((s, l) => s + (of(l) ?? 0), 0);
  return {
    row,
    km: sum(totalDistanceM) / 1000,
    vertical: (sum(totalAscentM) + sum(totalDescentM) / 2) / 100,
    grade: roughness(row.route) ?? UNGRADED_AS,
    weight: row.exact ? 1 : 1 / 3
  };
});
type Fitted = (typeof rows)[number];

const hours = ([flat, up, grade]: Params, r: Fitted) => r.km * flat + r.vertical * up * Math.exp(grade * r.grade);

function fit(on: Fitted[]): Params {
  let best: Params = [0, 0, 0];
  let least = Infinity;
  for (const grade of GRADE) {
    const slowed = on.map((r) => r.vertical * Math.exp(grade * r.grade));
    for (const flat of FLAT) {
      for (const up of UP) {
        let miss = 0;
        for (let i = 0; i < on.length && miss < least; i++) {
          miss += on[i].weight * Math.abs((on[i].km * flat + slowed[i] * up) / on[i].row.hours - 1);
        }
        if (miss < least) [least, best] = [miss, [flat, up, grade]];
      }
    }
  }
  return best;
}

const say = ([flat, up, grade]: Params, by = 1) =>
  `${(flat * by * 60).toFixed(1)} min a km, ${(up * by * 60).toFixed(1)} min per 100 m up, ×${Math.exp(grade).toFixed(2)} a grade`;

const all = fit(rows);
console.log(`Middle:  ${say(all)}\nErring long, ×${LATE}: ${say(all, LATE)}`);

const without = new Map<string, Params>();
for (const group of new Set(rows.map((r) => r.row.group))) without.set(group, fit(rows.filter((r) => r.row.group !== group)));
const byRow = new Map(rows.map((r) => [r.row, r]));
const cross = (by: number) => (r: Pick<Row, 'legs' | 'route'>) => {
  const f = byRow.get(r as Row)!;
  return hours(without.get(f.row.group)!, f) * by;
};
console.log('\nCROSS-VALIDATED ON THE TRAINING ROUTES');
tables(rows.map((r) => r.row), { 'fitted middle': cross(1), [`×${LATE}`]: cross(LATE), [`×${LATE}, ×1.25 to be safe`]: cross(LATE * 1.25) });
