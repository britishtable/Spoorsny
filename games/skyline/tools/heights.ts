/**
 * Fetches each region's terrain archive and lays its heights out as one grid in work/.
 *   npm run heights                    every region in tools/tiles/regions.json
 *   npm run heights -- cape-town       only these
 * An archive already in app/static/tiles is used if it is the one the app's list names; otherwise
 * it is downloaded from tiles.spoorsny.app and kept in work/. Either way its sha256 is checked.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bufferSource, readTerrain, type Box } from './lib/terrain';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)), REPO = here('../../../'), WORK = here('../work/');
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8')), want = process.argv.slice(2);
const listed = json(`${REPO}app/src/lib/map/tile-regions.json`).regions as { id: string; files: { name: string; sha256: string }[] }[];
const regions = json(`${REPO}tools/tiles/regions.json`).regions as { id: string; bbox: Box }[];
for (const id of want) if (!regions.some((r) => r.id === id)) throw new Error(`No region is called ${id}`);
mkdirSync(WORK, { recursive: true });
const sum = (b: Buffer) => createHash('sha256').update(b).digest('hex');

for (const r of regions) {
  if (want.length && !want.includes(r.id)) continue;
  const sha = listed.find((l) => l.id === r.id)?.files.find((f) => f.name === 'terrain')?.sha256;
  if (!sha) { console.log(`${r.id}: no terrain is listed, left out`); continue; }
  const name = `terrain-${r.id}.${sha.slice(0, 8)}.pmtiles`;
  let b: Buffer | null = null;
  for (const p of [`${WORK}${name}`, `${REPO}app/static/tiles/terrain-${r.id}.pmtiles`]) if (!b && existsSync(p)) { const f = readFileSync(p); if (sum(f) === sha) b = f; }
  if (!b) {
    const url = `https://tiles.spoorsny.app/${name}`, res = await fetch(url);
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    b = Buffer.from(await res.arrayBuffer());
    if (sum(b) !== sha) throw new Error(`${url} is not the file the app's list names`);
    writeFileSync(`${WORK}${name}`, b);
  }
  const { grid, tiles, missing } = await readTerrain(bufferSource(b, name), r.bbox), { z, ...rest } = grid;
  writeFileSync(`${WORK}${r.id}.f32`, Buffer.from(z.buffer)); writeFileSync(`${WORK}${r.id}.json`, JSON.stringify(rest));
  let top = -Infinity; for (const v of z) if (v > top) top = v;
  console.log(`${r.id}: ${grid.w} by ${grid.h} cells from ${tiles} tiles (${missing} not in the archive), top ${top.toFixed(0)} m`);
}
