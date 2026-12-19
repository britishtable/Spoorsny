// Checks the map archives the committed list (src/lib/map/tile-regions.json) names, on disk or
// where they are published.
//
//   npm run tiles:verify   the archives in static/tiles are the listed ones
//   npm run tiles:check    every listed archive answers at tiles.spoorsny.app, whole
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const LIST_PATH = resolve(app, 'src/lib/map/tile-regions.json');
export const TILES_DIR = resolve(app, 'static/tiles');
/** The same address as TILE_HOST in src/lib/map/tile-manifest.ts; a test pins the two. */
export const PUBLIC_HOST = 'https://tiles.spoorsny.app';

/** @typedef {import('./tile-manifest.mjs').TileList} TileList */
/** @typedef {{ local: string, remote: string, bytes: number, sha256: string }} Archive */

/** @param {string} path @returns {Promise<string>} */
export function sha256(path) {
  return new Promise((done, fail) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', fail)
      .on('end', () => done(hash.digest('hex')));
  });
}

/** @returns {TileList} */
export const readList = () => JSON.parse(readFileSync(LIST_PATH, 'utf-8'));

/**
 * Every archive the list names: its name on disk, and its published name, which carries the
 * start of its sha256 so that a changed map is a new address.
 * @param {TileList} list @returns {Archive[]}
 */
export function archivesOf(list) {
  const of = (/** @type {{ name: string, bytes: number, sha256: string }} */ f, /** @type {string} */ place) => ({
    local: `${f.name}-${place}.pmtiles`,
    remote: `${f.name}-${place}.${f.sha256.slice(0, 8)}.pmtiles`,
    bytes: f.bytes,
    sha256: f.sha256
  });
  return [...list.regions.flatMap((r) => r.files.map((f) => of(f, r.id))), ...list.country.map((f) => of(f, 'za'))];
}

/** @param {TileList} list @param {string} dir @returns {Promise<string[]>} what is wrong, in words */
export async function localProblems(list, dir) {
  const problems = [];
  for (const a of archivesOf(list)) {
    const path = join(dir, a.local);
    if (!existsSync(path)) problems.push(`${a.local} is absent`);
    else if ((await sha256(path)) !== a.sha256) problems.push(`${a.local} is not the file the list names`);
  }
  return problems;
}

/**
 * What is wrong with one published archive, or null. Asks for one byte: the answer says how
 * long the whole file is, and proves the server reads by ranges, which the map needs.
 * @param {Archive} a @param {string} host @param {typeof fetch} fetcher @returns {Promise<string | null>}
 */
export async function remoteProblem(a, host, fetcher = fetch) {
  try {
    const r = await fetcher(`${host}/${a.remote}`, { headers: { range: 'bytes=0-0' } });
    await r.body?.cancel();
    if (r.status !== 206) return `${a.remote} answered ${r.status}, not 206`;
    const total = Number(/\/(\d+)$/.exec(r.headers.get('content-range') ?? '')?.[1]);
    return total === a.bytes ? null : `${a.remote} is ${total} bytes, not ${a.bytes}`;
  } catch (e) {
    return `${a.remote} could not be read: ${e instanceof Error ? e.message : e}`;
  }
}

/** @param {TileList} list @param {string} host @param {typeof fetch} [fetcher] @returns {Promise<string[]>} */
export async function remoteProblems(list, host, fetcher = fetch) {
  const all = await Promise.all(archivesOf(list).map((a) => remoteProblem(a, host, fetcher)));
  return all.filter((p) => p !== null);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const remote = process.argv[2] === 'remote';
  const list = readList();
  const problems = remote ? await remoteProblems(list, PUBLIC_HOST) : await localProblems(list, TILES_DIR);
  const where = remote ? PUBLIC_HOST : 'static/tiles';
  if (problems.length > 0) {
    console.error(`The maps at ${where} do not match src/lib/map/tile-regions.json:`);
    for (const p of problems) console.error(`  - ${p}`);
    console.error(remote ? 'Publish them first: npm run tiles:publish' : 'If they were rebuilt on purpose: npm run tiles:list');
    process.exit(1);
  }
  console.log(`tiles: all ${archivesOf(list).length} archives at ${where} match the list`);
}
