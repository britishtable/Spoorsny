// What the native build needs on disk before it starts. Fonts and route data are
// gitignored, so a missing one would not fail the build: the app would install
// fine and be broken the first time it is offline. The regions' maps are not in
// the app: it reads them from tiles.spoorsny.app, or from regions the hiker downloaded. The
// sparse map of the country is, so there is always a map.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MIN_FONT_GLYPHS = 100;
/** The country backdrop (src/lib/map/backdrop.ts): the two archives the app carries. */
export const CARRIED_TILES = ['backdrop-za.pmtiles', 'backdrop-relief-za.pmtiles'];
// Both are several megabytes (tools/tiles/report-size.mjs); less than this is a stub or a cut-off copy.
const MIN_CARRIED_BYTES = 1024 * 1024;

function sizeOf(path) {
  return existsSync(path) ? statSync(path).size : -1;
}

function countFiles(dir, ext) {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir, { withFileTypes: true }).reduce(
    (n, e) =>
      n + (e.isDirectory() ? countFiles(join(dir, e.name), ext) : e.name.endsWith(ext) ? 1 : 0),
    0
  );
}

/** @param {string} staticDir @returns {string[]} the human names of what is absent or too small */
export function missingAssets(staticDir) {
  const missing = [];
  if (countFiles(join(staticDir, 'fonts'), '.pbf') <= MIN_FONT_GLYPHS) {
    missing.push(`fonts (${MIN_FONT_GLYPHS} or fewer .pbf glyph files)`);
  }
  for (const f of ['data/tile-regions.json', 'data/routes-index.json', 'data/route-lines.geojson', 'data/network-hex-river.geojson', 'maplibre/maplibre-gl-worker.mjs']) {
    if (sizeOf(join(staticDir, f)) < 0) missing.push(f);
  }
  if (countFiles(join(staticDir, 'data', 'routes'), '.json') < 1) {
    missing.push('data/routes/*.json (no route files)');
  }
  for (const f of CARRIED_TILES) {
    if (sizeOf(join(staticDir, 'tiles', f)) < MIN_CARRIED_BYTES) {
      missing.push(`tiles/${f} (absent or under 1 MB: build it with tools/tiles/build-backdrop.sh)`);
    }
  }
  return missing;
}

/**
 * Takes every region's map out of the built app's tiles folder, leaving the country backdrop.
 * Vite copies all of static/ into the build.
 * @param {string} tilesDir
 */
export function keepOnlyBackdrop(tilesDir) {
  if (!existsSync(tilesDir)) return;
  for (const name of readdirSync(tilesDir)) {
    if (!CARRIED_TILES.includes(name)) rmSync(join(tilesDir, name), { recursive: true, force: true });
  }
}

/** Where the installed app finds accounts, reviews and reports. */
export const LIVE_SERVER = 'https://api.spoorsny.app';

/**
 * The environment for the native `vite build`. A process variable beats
 * .env.local in Vite, so a developer's local server address cannot reach
 * the app: an installed app always talks to the live server.
 * @param {Record<string, string | undefined>} env
 * @returns {Record<string, string | undefined>}
 */
export function nativeEnv(env) {
  return { ...env, VITE_API_BASE_URL: LIVE_SERVER, BASE_PATH: '', VITE_KS_NATIVE: '1' };
}

/**
 * RevenueCat's key for the app is its public one for Google Play, "goog_...". What is built into the app
 * can be read by anyone who has it, so a secret key ("sk_...") must never get this far.
 * @param {Record<string, string | undefined>} env the build's settings, from the environment and the .env files
 * @returns {string | null} what is wrong, or null
 */
export function wrongStoreKey(env) {
  const key = env.VITE_REVENUECAT_ANDROID_KEY?.trim();
  if (!key || key.startsWith('goog_')) return null;
  return "VITE_REVENUECAT_ANDROID_KEY is not RevenueCat's public key for Google Play, which starts with goog_."
    + (key.startsWith('sk_') ? ' It is a secret key: it belongs on the server and nowhere else.' : '');
}

/**
 * Deletes every source map under the built app, so none goes into the APK. Sentry's plugin
 * already deletes the maps it uploads; this also catches any it left, and any a build without
 * the token made some other way.
 * @param {string} dir
 * @returns {string[]} the paths deleted
 */
export function removeSourceMaps(dir) {
  if (!existsSync(dir)) return [];
  const gone = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) gone.push(...removeSourceMaps(p));
    else if (e.name.endsWith('.map')) {
      rmSync(p, { force: true });
      gone.push(p);
    }
  }
  return gone;
}
