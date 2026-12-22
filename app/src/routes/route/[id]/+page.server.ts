import { readFileSync } from 'node:fs';
import type { RouteIndexEntry } from '$lib/data/types';
import { NATIVE } from '$lib/native/flag';
import { FORMER_IDS } from '$lib/data/former-ids';
import type { EntryGenerator } from './$types';

// The native build has no prerendered routes: the page loads at run time.
export const prerender = !NATIVE;

// entries() runs during the build and does NOT receive SvelteKit's asset-serving
// fetch, so read the generated index straight off disk (cwd is app/).
export const entries: EntryGenerator = () => {
  const index = JSON.parse(readFileSync('static/data/routes-index.json', 'utf-8')) as RouteIndexEntry[];
  // A retired id is prerendered too, as a redirect to the route that took its place.
  return [...index.map((e) => ({ id: e.id })), ...Object.keys(FORMER_IDS).map((id) => ({ id }))];
};
