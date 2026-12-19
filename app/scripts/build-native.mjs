// The Android web build: same code, run-time route data, no server address.
// Run as `npm run build:native`; output goes to build-native/.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepOnlyBackdrop, missingAssets, nativeEnv } from './native-assets.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(cmd, args, env = process.env) {
  // npm is a .cmd shim on Windows and needs a shell; node's path may contain
  // spaces and must not go through one. All args are fixed strings.
  const shell = cmd === npm && process.platform === 'win32';
  const r = spawnSync(cmd, args, { cwd: app, stdio: 'inherit', env, shell });
  if (r.status !== 0) process.exit(r.status ?? 1);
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

run(process.execPath, [resolve(app, 'node_modules/vite/bin/vite.js'), 'build'], nativeEnv(process.env));

// The app carries no region's map: it reads them from tiles.spoorsny.app, or the regions its user
// downloaded (src/lib/map/region-packs.ts). Vite copies all of static/, so they are taken
// out. The sparse map of the country stays: with it there is always a map.
keepOnlyBackdrop(resolve(app, 'build-native', 'tiles'));
