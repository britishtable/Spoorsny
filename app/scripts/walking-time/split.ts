/**
 * Picks the routes held out of the fitting, once, with a fixed seed: a third of the routes in each
 * band of grade, those timed one way up and those timed as a whole apart. Every time of a held-out
 * route, and of a route on the same ground, is held out. Writes tools/walking-time/held-out.json.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scrambleRange } from '../../src/lib/data/grade';
import { TOOLS, truthRows, type Row } from './rows';

const SEED = 20261224;
const OUT = resolve(TOOLS, 'held-out.json');

function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function band(r: Row): string {
  const g = scrambleRange(r.route.grade);
  if (!g) return 'none';
  const mid = (g.lo + g.hi) / 2;
  return mid < 2 ? 'easy' : mid < 4 ? 'middle' : 'hard';
}

if (existsSync(OUT)) throw new Error(`${OUT} exists: the split is made once`);
const strata = new Map<string, Set<string>>();
for (const r of truthRows()) {
  if (r.leg === 'down') continue;
  if ([...strata.values()].some((s) => s.has(r.group))) continue;
  const key = `${r.leg === 'up' ? 'up' : 'whole'} ${band(r)}`;
  strata.set(key, (strata.get(key) ?? new Set()).add(r.group));
}
const next = random(SEED);
const held: string[] = [];
for (const [key, groups] of [...strata].sort(([a], [b]) => (a < b ? -1 : 1))) {
  const order = [...groups].sort();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const take = order.slice(0, Math.round(order.length / 3));
  console.log(`${key}: ${take.length} of ${order.length} held out`);
  held.push(...take);
}
writeFileSync(OUT, JSON.stringify({ seed: SEED, groups: held.sort() }, null, 2) + '\n');
