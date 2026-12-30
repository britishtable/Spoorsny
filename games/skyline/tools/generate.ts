/**
 * Makes the views: src/content/views.json (the list) and public/views/<id>.json (one drawing each).
 *
 *   npm run heights && npm run views          real ground, every region
 *   npm run views -- cape-town cederberg      only these, then the list is put together again
 *   npm run views -- --no-list hex-river   makes one region and leaves the list alone, so several can run at once
 *   npm run views -- --list                only puts the list together
 *   npm run views:sample                      the made-up island
 *
 * Seeded: the same heights and names give the same views.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gridGround, type Grid, type GridGround } from './lib/ground';
import { pickViews, type Made } from './lib/pick';
import { SAMPLE_REGION, sampleLand, type Named } from './lib/sampleland';
import { checkTruths } from './lib/truths';
import { areaFinder } from './lib/areas';
import type { Content, View, ViewEntry } from '../src/content/types';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const REPO = here('../../../'), WORK = here('../work/'), OUT = here('../public/views/'), LIST = here('../src/content/views.json');
const args = process.argv.slice(2), sample = args.includes('--sample'), only = args.filter((a) => !a.startsWith('--'));
const PER_REGION = 14, json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
mkdirSync(WORK, { recursive: true });

function loadGrid(id: string): GridGround {
  const m = json(`${WORK}${id}.json`) as Omit<Grid, 'z'>, b = readFileSync(`${WORK}${id}.f32`);
  return gridGround({ ...m, z: new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) });
}
/** How often the guide's own words name a place: a fair stand-in for how well known it is. */
function fameIn(region: string): (name: string) => number {
  const text = ['routes.json', `trail-notes-${region}.json`, `route-summaries-${region}.json`, 'route-summaries.json']
    .filter((f) => existsSync(`${REPO}data/${f}`)).map((f) => readFileSync(`${REPO}data/${f}`, 'utf8')).join('\n').replace(/[’‘]/g, "'").toLowerCase();
  return (name) => text.split(name.replace(/[’‘]/g, "'").replace(/\s*\(.*\)/, '').toLowerCase()).length - 1;
}

const UNSOUND_FROM = 3100;
const saved = (id: string) => `${WORK}views-${id}.json`;
if (sample) {
  const land = sampleLand(), real = new Set<string>();
  for (const f of readdirSync(`${REPO}data`)) if (/^map-names-/.test(f)) for (const n of json(`${REPO}data/${f}`).names) real.add(n.name.toLowerCase());
  for (const n of land.names) if (real.has(n.name.toLowerCase())) throw new Error(`${n.name} is a real place: call it something else`);
  const heights = land.names.filter((n) => n.kind === 'peak').map((n) => n.ele!).sort((a, b) => b - a);
  const fame = (name: string) => { const n = land.names.find((q) => q.name === name); return n?.ele ? Math.round(40 / (1 + heights.indexOf(n.ele))) : 0; };
  assemble([SAMPLE_REGION], new Map([[SAMPLE_REGION.id, pickViews(SAMPLE_REGION, land.ground, land.names, fame, 24, console.log)]]), true);
} else {
  const regions = json(`${REPO}tools/tiles/regions.json`).regions as { id: string; label: string }[];
  for (const id of only) if (!regions.some((r) => r.id === id)) throw new Error(`No region is called ${id}`);
  const area = areaFinder(json(`${REPO}data/areas.json`).areas, json(`${REPO}data/areas.geojson`).features);
  for (const r of regions) {
    if (args.includes('--list') || (only.length && !only.includes(r.id))) continue;
    if (!existsSync(`${WORK}${r.id}.f32`)) throw new Error(`No heights for ${r.id}: run "npm run heights" first`);
    const g = loadGrid(r.id);
    // The terrain archives are wrong round 3 107 m: the tiling blended their encoded bytes, which near that height
    // decode to walls thousands of metres high. A region that reaches it has no views until its archive is rebuilt.
    if (g.grid.z.some((v) => v > UNSOUND_FROM)) { rmSync(saved(r.id), { force: true }); console.log(`${r.id}: left out, its heights are wrong where the ground passes ${UNSOUND_FROM} m`); continue; }
    const names = json(`${REPO}data/map-names-${r.id}.json`).names as Named[], fame = fameIn(r.id);
    // Things a person who has stood there knows. If the numbers disagree, nothing is written.
    const wrong = checkTruths(r.id, g, names);
    if (wrong.length) throw new Error(`${r.id}: the heights contradict what is known to be true:\n  ${wrong.join('\n  ')}`);
    const made = pickViews(r, g, names, fame, PER_REGION, console.log);
    for (const { view } of made) { const p = view.peaks[view.answer], a = area(p.lon, p.lat); if (a) view.area = a; }
    writeFileSync(saved(r.id), JSON.stringify(made));
    console.log(`${r.id}: ${made.length} views`);
  }
  const all = new Map<string, Made[]>(), missing: string[] = [];
  for (const r of regions) if (existsSync(saved(r.id))) all.set(r.id, json(saved(r.id))); else missing.push(r.id);
  if (missing.length) console.log(`Not in the list yet, because their views have not been made: ${missing.join(', ')}`);
  if (!args.includes('--no-list')) assemble(regions, all, false);
}

function assemble(regions: { id: string; label: string }[], all: Map<string, Made[]>, isSample: boolean) {
  const flat = [...all.values()].flat().sort((a, b) => a.hard - b.hard || (a.view.id < b.view.id ? -1 : 1));
  if (flat.length < 5) throw new Error(`Only ${flat.length} views: not enough for a daily round`);
  rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
  let bytes = 0;
  // The easiest third is for the start of a round, the hardest for its end.
  const views: ViewEntry[] = flat.map(({ view }, i) => {
    const text = JSON.stringify(view satisfies View); bytes += text.length;
    writeFileSync(`${OUT}${view.id}.json`, text);
    return { id: view.id, region: view.region, level: (1 + Math.floor((3 * i) / flat.length)) as 1 | 2 | 3, from: view.from.name, peak: view.peaks[view.answer].name, find: !!view.find };
  });
  const content: Content = { sample: isSample, regions: regions.filter((r) => all.get(r.id)?.length).map(({ id, label }) => ({ id, label })), views };
  writeFileSync(LIST, JSON.stringify(content, null, 1) + '\n');
  console.log(`${views.length} views, ${views.filter((v) => v.find).length} with summits to tap, ${(bytes / 1024 / views.length).toFixed(0)} KB each on average`);
}
