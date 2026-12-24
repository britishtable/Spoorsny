/**
 * What the emergency sheet names at every point of a region's path network, for
 * tools/exits/check_nearest.py to hold against the roads and paths of OpenStreetMap.
 *
 *     npx tsx --tsconfig tsconfig.scripts.json scripts/ways-out-answers.ts <region> > answers.json
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { trailNet, type NetworkFile } from '../src/lib/map/trail-route';
import { EXIT_CAP_M, nearestOf, SHELTER_CAP_M, walkSteps, type Nearest, type Place } from '../src/lib/map/ways-out';

const dataDir = resolve(import.meta.dirname, '../../data');
const read = <T>(name: string) => JSON.parse(readFileSync(resolve(dataDir, name), 'utf-8')) as T;
const region = process.argv[2];

const network = read<NetworkFile>(`network-${region}.geojson`);
// The region's own places and its neighbours'; those too far off fall to the caps.
const files = readdirSync(dataDir).filter((f) => /^exits-.*\.json$/.test(f)).map((f) => read<{ exits: Place[]; shelters: Place[] }>(f));
const [exits, shelters] = [files.flatMap((f) => f.exits), files.flatMap((f) => f.shelters)];
const steps = walkSteps(trailNet(network), shelters, exits);
let step = steps.next();
while (!step.done) step = steps.next();
const walks = step.value;

const say = (n: Nearest) => (n === null || n === 'none' ? n : { name: n.place.name, how: n.how });
const answers: Record<string, { exit: ReturnType<typeof say>; shelter: ReturnType<typeof say> }> = {};
for (const f of network.features) {
  const lines = (f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][];
  for (const [lon, lat] of lines.flat()) {
    answers[`${lon},${lat}`] ??= {
      exit: say(nearestOf(exits, { lon, lat }, EXIT_CAP_M, 'exits', walks)),
      shelter: say(nearestOf(shelters, { lon, lat }, SHELTER_CAP_M, 'shelters', walks))
    };
  }
}
process.stdout.write(JSON.stringify(answers));
