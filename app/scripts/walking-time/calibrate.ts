/**
 * How the walking-time formulas do against every published time, the fitted and the held-out routes together
 * (scored once apart on 2026-12-24), and where they miss most:
 *
 *   npm run build:data && npx tsx --tsconfig tsconfig.scripts.json scripts/walking-time/calibrate.ts [--write]
 *
 * A ratio is the formula's time over the middle of the stated range. A day is a whole walk with one time, or a
 * guide's time up and its time down together. `--write` measures the ground again into stated-times.json, which
 * calibrate.test.ts holds the model to: the tests run without the built data.
 */
import { createHash } from 'node:crypto';
import { readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { roughness, type Ground } from '../../src/lib/map/walking-time';
import { FORMULAS, quantile } from './score';
import { ground } from './formulas';
import { readJson, truthRows, type Leg, type Row } from './rows';

export interface StatedTime {
  route: string;
  leg: Leg;
  /** The time is for this very way. */
  exact: boolean;
  /** The middle of the stated range. */
  hours: number;
  rough: number | null;
  /** Walked one after the other. */
  legs: Ground[];
}
export interface StatedFile {
  about: string;
  refresh: string;
  /** linesPrint of the routes when their ground was measured. */
  lines: string;
  times: StatedTime[];
}
const here = dirname(fileURLToPath(import.meta.url));
export const STATED = resolve(here, 'stated-times.json');
const LINES = resolve(here, '../../../data');

/** A fingerprint of the lines these routes are drawn by, as committed in data/: it changes when one of them does. */
export function linesPrint(routes: string[]): string {
  const wanted = new Set(routes);
  type Lines = { features: { properties: { routeId?: string; route?: string }; geometry: unknown }[] };
  const drawn = readdirSync(LINES).filter((f) => /^(route-lines|network-.+)\.geojson$/.test(f)).sort().flatMap((f) =>
    readJson<Lines>(resolve(LINES, f)).features
      .filter(({ properties: p }) => wanted.has(p.routeId ?? p.route ?? ''))
      .map(({ properties: p, geometry }) => JSON.stringify([p.routeId ?? p.route, geometry])));
  return createHash('sha256').update(drawn.sort().join('\n')).digest('hex').slice(0, 16);
}

export const stated = (rows: Row[]): StatedTime[] =>
  rows.map((r) => ({
    route: r.id, leg: r.leg, exact: r.exact, hours: r.hours, rough: roughness(r.route),
    legs: r.legs.map(ground).map(({ distanceM, climbM, descentM }) =>
      ({ distanceM: Math.round(distanceM), climbM: Math.round(climbM), descentM: Math.round(descentM) }))
  }));

/** Whole days: the walks timed as one, and each guide's way up with the way down it times. */
export function days<T extends { leg: Leg; hours: number; legs: unknown[] }>(rows: T[], id: (r: T) => string): T[] {
  return rows.flatMap((r) => {
    if (r.leg === 'once' || r.leg === 'round') return [r];
    const down = r.leg === 'up' && rows.find((d) => d.leg === 'down' && id(d) === id(r));
    return down ? [{ ...r, hours: r.hours + down.hours, legs: [...r.legs, ...down.legs] }] : [];
  });
}

function main(write: boolean): void {
  const rows = truthRows(true);
  if (write) {
    const about = 'Published walking times with the ground each covers, made by calibrate.ts from truth.json and more-times.json.';
    const refresh = 'Measure it again, in app/: npm run build:data && npx tsx --tsconfig tsconfig.scripts.json scripts/walking-time/calibrate.ts --write';
    const times = stated(rows).map((r) => `    ${JSON.stringify(r)}`).join(',\n');
    writeFileSync(STATED, `{\n  "about": ${JSON.stringify(about)},\n  "refresh": ${JSON.stringify(refresh)},\n` +
      `  "lines": "${linesPrint(rows.map((r) => r.id))}",\n  "times": [\n${times}\n  ]\n}\n`);
    console.log(`${rows.length} times written to ${STATED}`);
  }
  const sets: [string, Row[]][] = [
    ['Up, one way', rows.filter((r) => r.leg === 'up')],
    ['Down, this very way', rows.filter((r) => r.leg === 'down' && r.exact)],
    ["Down, 'depending on route'", rows.filter((r) => r.leg === 'down' && !r.exact)],
    ['Whole walks', rows.filter((r) => r.leg === 'once' || r.leg === 'round')],
    ['Days: whole walks, and up with down', days(rows, (r) => r.id)]
  ];
  for (const [title, set] of sets) {
    console.log(`\n${title} (${set.length})`);
    for (const [name, f] of Object.entries(FORMULAS)) {
      const ratios = set.map((r) => f(r) / r.hours);
      const at = (p: number) => quantile(ratios, p).toFixed(2);
      console.log(`  ${name.padEnd(24)} middle ${at(0.5)} · 10th ${at(0.1)} · 25th ${at(0.25)} · 75th ${at(0.75)} · 90th ${at(0.9)}`);
    }
  }
  const typical = FORMULAS['Spoorsny, typical'];
  const miss = (r: Row) => Math.abs(Math.log(typical(r) / r.hours));
  console.log('\nThe fifteen worst for the typical time, loosely timed ways down apart');
  for (const r of rows.filter((x) => x.exact).sort((a, b) => miss(b) - miss(a)).slice(0, 15)) {
    const g = r.legs.map(ground);
    const sum = (of: (x: Ground) => number) => Math.round(g.reduce((s, x) => s + of(x), 0));
    console.log(`  ${(typical(r) / r.hours).toFixed(2)}  ${typical(r).toFixed(1)} h for ${r.range.join('-')} h  ${r.leg}  ` +
      `${(sum((x) => x.distanceM) / 1000).toFixed(1)} km +${sum((x) => x.climbM)} -${sum((x) => x.descentM)}  grade ${roughness(r.route) ?? 'none'}  ${r.id}`);
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('walking-time/calibrate.ts')) main(process.argv.includes('--write'));
