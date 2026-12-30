/**
 * Scores walking-time formulas against published times, beside Naismith and Tobler.
 *
 *   npm run build:data
 *   npm run walking-time                       the routes the model is fitted on
 *   npm run walking-time -- --held-out "why"   the held-out routes; each run is written down
 *   npm run walking-time -- --recorded <dir>   recorded hikes: a folder of GPX files with times
 *
 * The folder of recorded hikes may hold routes.json, { "<file>.gpx": { "grade": "3", "difficulty":
 * "Mountain hiking (SAC T2)" } }, for the grade of the route walked; a hike it does not name is
 * scored as ungraded. A hike is scored over its own track, against the whole time out and against
 * the time moving. The files are read and nothing of them is kept: keep the folder out of the repo.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error jsdom ships no types
import { JSDOM } from 'jsdom';
import { buildSummary } from '../../src/lib/hike/summary';
import { parseGpx } from '../../src/lib/tracks/gpx';
import type { Point3 } from '../../src/lib/map/profile';
import { cautious, langmuir, naismith, spoorsny, tobler, typical, type Formula } from './formulas';
import { readJson, TOOLS, truthRows, type Row } from './rows';

export const FORMULAS: Record<string, Formula> = {
  Naismith: naismith,
  'Naismith, Langmuir': langmuir,
  Tobler: tobler,
  'Spoorsny, typical': typical,
  'Spoorsny, to allow': spoorsny,
  'Spoorsny, to be safe': cautious
};

export interface Score {
  n: number;
  /** Average miss, as a share of the true time. */
  miss: number;
  /** Middle of estimate / true time. */
  ratio: number;
  /** Shares of rows shorter than the true time, and than the low end of its stated range. */
  short: number;
  belowRange: number;
  /** The worst short miss, as a share of the true time. */
  worst: { by: number; id: string } | null;
}

export function quantile(of: number[], p: number): number {
  const sorted = [...of].sort((a, b) => a - b);
  const at = (sorted.length - 1) * p;
  const [lo, hi] = [sorted[Math.floor(at)], sorted[Math.ceil(at)]];
  return lo + (hi - lo) * (at - Math.floor(at));
}

export function score(rows: Row[], f: Formula): Score {
  const all = rows.map((r) => ({ r, ratio: f(r) / r.hours, below: f(r) < r.range[0] }));
  const share = (k: number) => k / rows.length;
  const low = all.reduce((m, x) => (x.ratio < m.ratio ? x : m), all[0]);
  return {
    n: rows.length,
    miss: share(all.reduce((s, x) => s + Math.abs(x.ratio - 1), 0)),
    ratio: quantile(all.map((x) => x.ratio), 0.5),
    short: share(all.filter((x) => x.ratio < 1).length),
    belowRange: share(all.filter((x) => x.below).length),
    worst: low.ratio < 1 ? { by: 1 - low.ratio, id: low.r.id } : null
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function table(title: string, rows: Row[], formulas = FORMULAS): void {
  if (!rows.length) return;
  console.log(`\n${title} (${rows.length})`);
  for (const [name, f] of Object.entries(formulas)) {
    const s = score(rows, f);
    console.log(
      `  ${name.padEnd(24)} miss ${pct(s.miss).padStart(4)} · middle ratio ${s.ratio.toFixed(2)} · shorter ${pct(s.short).padStart(4)}` +
      ` · below the range ${pct(s.belowRange).padStart(4)} · worst ${s.worst ? `-${pct(s.worst.by)} ${s.worst.id.split('--').pop()}` : 'none short'}`
    );
  }
}

export function tables(rows: Row[], formulas = FORMULAS): void {
  table('Up, one way', rows.filter((r) => r.leg === 'up'), formulas);
  table('Whole walks', rows.filter((r) => r.leg === 'once' || r.leg === 'round'), formulas);
  table('Down, this very way', rows.filter((r) => r.leg === 'down' && r.exact), formulas);
  table("Down, 'depending on route'", rows.filter((r) => r.leg === 'down' && !r.exact), formulas);
}

const heldGroups = () => new Set(readJson<{ groups: string[] }>(resolve(TOOLS, 'held-out.json')).groups);
export const training = () => truthRows().filter((r) => !heldGroups().has(r.group));

function heldOut(why: string): Row[] {
  if (!why) throw new Error('Say why the held-out routes are scored: --held-out "why"');
  appendFileSync(resolve(TOOLS, 'held-out-runs.txt'), `${new Date().toISOString()} ${why}\n`);
  return truthRows().filter((r) => heldGroups().has(r.group));
}

/** Recorded hikes as rows: over the track itself, timed whole or moving. */
export function recorded(dir: string): { whole: Row[]; moving: Row[] } {
  globalThis.DOMParser ??= new JSDOM().window.DOMParser;
  const about = resolve(dir, 'routes.json');
  const routes = existsSync(about) ? readJson<Record<string, Partial<Row['route']>>>(about) : {};
  const out = { whole: [] as Row[], moving: [] as Row[] };
  for (const file of readdirSync(dir).filter((f) => /\.gpx$/i.test(f)).sort()) {
    for (const track of parseGpx(readFileSync(resolve(dir, file), 'utf8'), file)) {
      const times = track.segments.flat().flatMap((p) => (p[3] === null ? [] : [p[3]]));
      if (times.length < 2) {
        console.warn(`${file}: no times, left out`);
        continue;
      }
      const [startedAt, finishedAt] = [times[0], times[times.length - 1]];
      const { actual } = buildSummary({ plan: null, track, passes: [], startedAt, finishedAt, hideEnds: false });
      const row = (seconds: number): Row => ({
        id: file, group: file, leg: 'once', exact: true, area: '',
        hours: seconds / 3600, range: [seconds / 3600, seconds / 3600],
        route: { grade: routes[file]?.grade ?? null, difficulty: routes[file]?.difficulty ?? null },
        legs: track.segments.map((s) => s.map((p): Point3 => (p[2] === null ? [p[0], p[1]] : [p[0], p[1], p[2]])))
      });
      out.whole.push(row(actual.elapsedS));
      if (actual.movingS) out.moving.push(row(actual.movingS));
    }
  }
  return out;
}

function main(args: string[]): void {
  const [mode, value] = args;
  if (mode === '--recorded') {
    const rows = recorded(resolve(value));
    table('Recorded hikes, the whole time out', rows.whole);
    table('Recorded hikes, the time moving', rows.moving);
  } else if (mode === '--held-out') {
    console.log('HELD-OUT ROUTES');
    tables(heldOut(value));
  } else {
    console.log('TRAINING ROUTES');
    tables(training());
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('walking-time/score.ts')) main(process.argv.slice(2));
