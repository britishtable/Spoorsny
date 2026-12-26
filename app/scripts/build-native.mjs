// The Android web build: same code, run-time route data, no server address.
// Run as `npm run build:native`; output goes to build-native/.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { keepOnlyBackdrop, missingAssets, nativeEnv, removeSourceMaps, wrongStoreKey } from './native-assets.mjs';
import { nativeRelease } from './sentry-upload.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(cmd, args, env = process.env) {
  // npm is a .cmd shim on Windows and needs a shell; node's path may contain
  // spaces and must not go through one. All args are fixed strings.
  const shell = cmd === npm && process.platform === 'win32';
  const r = spawnSync(cmd, args, { cwd: app, stdio: 'inherit', env, shell });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// Read as Vite will read them: the .env files, with the environment over them.
const wrong = wrongStoreKey(loadEnv('production', app, 'VITE_'));
if (wrong) {
  console.error(`Not building: ${wrong}`);
  process.exit(1);
}

run(npm, ['run', 'copy:maplibre']);
run(npm, ['run', 'build:data']);
run(npm, ['run', 'tiles:manifest']);

const missing = missingAssets(resolve(app, 'static'));
if (missing.length > 0) {
  console.error('Not building: the app would install but be broken. Missing:');
  for (const m of missing) console.error(`  - ${m}`);
  process.exit(1);
}

/**
 * The release the app being built will report (src/lib/errors/report.ts), for its source maps:
 * android/app/build.gradle numbers the build with the commit count, as here. Only asked for when
 * SENTRY_AUTH_TOKEN is set, since only then are maps uploaded. A build Gradle numbers with
 * -PversionCodeOverride (emulators only) reports another release, and its maps will not match.
 */
function sentryRelease() {
  if (!process.env.SENTRY_AUTH_TOKEN?.trim()) return {};
  const r = spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: app, encoding: 'utf-8' });
  const count = Number(r.stdout?.trim());
  if (r.status !== 0 || !Number.isInteger(count) || count < 1) {
    console.warn('Source maps not uploaded: the commit count, which names the release, could not be read.');
    return {};
  }
  const release = nativeRelease(count);
  console.log(`Uploading source maps to Sentry as ${release}`);
  return { KS_SENTRY_RELEASE: release };
}

run(process.execPath, [resolve(app, 'node_modules/vite/bin/vite.js'), 'build'], { ...nativeEnv(process.env), ...sentryRelease() });

// No source map goes into the APK: Capacitor copies all of build-native/.
removeSourceMaps(resolve(app, 'build-native'));

// The app carries no region's map: it reads them from tiles.spoorsny.app, or the regions its user
// downloaded (src/lib/map/region-packs.ts). Vite copies all of static/, so they are taken
// out. The sparse map of the country stays: with it there is always a map.
keepOnlyBackdrop(resolve(app, 'build-native', 'tiles'));
