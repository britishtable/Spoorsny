// Uploads the archives the committed list names to tiles.spoorsny.app (Cloudflare R2, set up in
// tools/tiles/r2). Only what is not there yet: a published name is never overwritten or deleted.
//
//   npm run tiles:publish
//
// Needs the cf CLI signed in as the profile `studenttrove` (cf auth login --profile studenttrove).
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { archivesOf, localProblems, PUBLIC_HOST, readList, remoteProblem, TILES_DIR } from './tile-files.mjs';

const BUCKET = 'spoorsny-tiles';
const PROFILE = 'studenttrove';

/** @param {import('./tile-files.mjs').Archive} a @returns {Promise<void>} */
function upload(a) {
  // cf is a .cmd shim on Windows and needs a shell; the only argument that is not fixed or
  // made of letters, digits, dots and dashes is the path, which is quoted.
  const args = ['r2', 'buckets', 'objects', 'upload', a.remote, '--bucket-name', BUCKET, '--file', `"${join(TILES_DIR, a.local)}"`,
    '--content-type', 'application/octet-stream', '--profile', PROFILE, '--quiet'];
  return new Promise((done, fail) => {
    const child = spawn('cf', args, { shell: true, stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('error', fail);
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${a.remote}: the upload failed (cf exit ${code})`))));
  });
}

const list = readList();
const wrong = await localProblems(list, TILES_DIR);
if (wrong.length > 0) {
  console.error('Not publishing: static/tiles does not match src/lib/map/tile-regions.json.');
  for (const w of wrong) console.error(`  - ${w}`);
  console.error('If the maps were rebuilt on purpose: npm run tiles:list');
  process.exit(1);
}

let uploaded = 0;
for (const a of archivesOf(list)) {
  const problem = await remoteProblem(a, PUBLIC_HOST);
  if (problem === null) continue;
  // Only a plain "not there" is a reason to upload. Anything else (no network, a wrong size
  // under a name that says what the bytes are) needs a person.
  if (!/answered 404/.test(problem)) throw new Error(problem);
  await upload(a);
  const back = await fetch(`${PUBLIC_HOST}/${a.remote}`);
  const got = createHash('sha256').update(new Uint8Array(await back.arrayBuffer())).digest('hex');
  if (back.status !== 200 || got !== a.sha256) throw new Error(`${a.remote} did not read back whole (${back.status})`);
  console.log(`published ${a.remote} (${(a.bytes / 1e6).toFixed(1)} MB)`);
  uploaded++;
}
console.log(`tiles: ${uploaded} uploaded, ${archivesOf(list).length - uploaded} already there`);
