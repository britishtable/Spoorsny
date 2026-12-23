import { readFileSync } from 'node:fs';
import type { AreaLink } from '$lib/seo/seo';
import { NATIVE } from '$lib/native/flag';
import type { EntryGenerator } from './$types';

// The native build has no prerendered pages: the page loads at run time.
export const prerender = !NATIVE;

// As for a route's page: entries() has no fetch, so the generated list is read off disk (cwd is app/).
export const entries: EntryGenerator = () => {
  const pages = JSON.parse(readFileSync('static/data/area-pages.json', 'utf-8')) as AreaLink[];
  return pages.map((p) => ({ id: p.id }));
};
