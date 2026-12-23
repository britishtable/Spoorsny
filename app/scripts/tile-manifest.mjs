// The list of every map archive: each region's four files, the two of the whole country, their
// sizes and sha256s, and a version per region that changes whenever any of its files does.
// Committed as src/lib/map/tile-regions.json: the site and the app take their map addresses
// from it, and the site publishes it so the app can tell when a downloaded region is old.
//
//   npm run tiles:list       rewrites the list from the archives in static/tiles, after a rebuild
//   npm run tiles:manifest   copies it to static/data, where the site and the app serve it
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LIST_PATH, sha256, TILES_DIR } from './tile-files.mjs';

/** The same four, in the same order, as TILE_ARCHIVES in src/lib/map/style.ts. */
export const TILE_NAMES = ['trails', 'contours', 'hillshade', 'terrain'];
/** The same two, in the same order, as BACKDROP_ARCHIVES in src/lib/map/backdrop-archives.ts. */
export const COUNTRY_NAMES = ['backdrop', 'backdrop-relief'];

/**
 * @typedef {{ name: string, bytes: number, sha256: string }} ManifestFile
 * @typedef {{ id: string, bytes: number, version: string, files: ManifestFile[], group?: string }} ManifestRegion
 * @typedef {{ regions: ManifestRegion[], country: ManifestFile[] }} TileList
 */

/**
 * @param {string} tilesDir where the .pmtiles files are
 * @param {(string | { id: string, group?: string })[]} regionIds each region, with its group (regions.json) if it has one
 * @returns {Promise<TileList>}
 */
export async function buildManifest(tilesDir, regionIds) {
  const pathOf = (/** @type {string} */ name, /** @type {string} */ place) => join(tilesDir, `${name}-${place}.pmtiles`);
  const entry = async (/** @type {string} */ name, /** @type {string} */ place) => {
    const path = pathOf(name, place);
    return { name, bytes: statSync(path).size, sha256: await sha256(path) };
  };
  /** @type {ManifestRegion[]} */
  const regions = [];
  for (const r of regionIds) {
    const { id, group } = typeof r === 'string' ? { id: r, group: undefined } : r;
    const absent = TILE_NAMES.map((name) => pathOf(name, id)).filter((p) => !existsSync(p));
    if (absent.length > 0) {
      console.warn(`tile manifest: ${id} left out, missing ${absent.map((p) => p.split(/[\\/]/).pop()).join(', ')}`);
      continue;
    }
    /** @type {ManifestFile[]} */
    const files = [];
    for (const name of TILE_NAMES) files.push(await entry(name, id));
    regions.push({
      id,
      bytes: files.reduce((n, f) => n + f.bytes, 0),
      version: createHash('sha256').update(files.map((f) => f.sha256).join('')).digest('hex').slice(0, 16),
      files,
      ...(group ? { group } : {})
    });
  }
  /** @type {ManifestFile[]} */
  const country = [];
  for (const name of COUNTRY_NAMES) if (existsSync(pathOf(name, 'za'))) country.push(await entry(name, 'za'));
  return { regions, country };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  if (process.argv[2] === 'list') {
    /** @type {{ id: string, group?: string }[]} */
    const ids = JSON.parse(readFileSync(resolve(app, '../tools/tiles/regions.json'), 'utf-8')).regions.map(
      (/** @type {{ id: string, group?: string }} */ r) => ({ id: r.id, ...(r.group ? { group: r.group } : {}) })
    );
    const list = await buildManifest(TILES_DIR, ids);
    if (list.regions.length < ids.length || list.country.length < COUNTRY_NAMES.length) {
      console.error('tile list: not rewritten. Every region and both country archives must be in static/tiles.');
      process.exit(1);
    }
    writeFileSync(LIST_PATH, JSON.stringify(list, null, 1) + '\n');
    console.log(`tile list: ${list.regions.map((r) => `${r.id} ${(r.bytes / 1e6).toFixed(1)} MB`).join(', ')}`);
  } else {
    const out = resolve(app, 'static/data/tile-regions.json');
    mkdirSync(dirname(out), { recursive: true });
    copyFileSync(LIST_PATH, out);
  }
}
