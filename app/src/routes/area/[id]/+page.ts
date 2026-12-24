import { error } from '@sveltejs/kit';
import { base } from '$app/paths';
import { NATIVE } from '$lib/native/flag';
import type { AreaLink, AreaPage } from '$lib/seo/seo';
import type { PageLoad } from './$types';

export const prerender = !NATIVE;

// One hiking area's routes as plain links (scripts/transform.ts writes the file), so every
// route can be reached, by a person or a search engine, with scripts turned off.
export const load: PageLoad = async ({ params, fetch }) => {
  const res = await fetch(`${base}/data/area-pages/${params.id}.json`);
  if (!res.ok) error(404, 'Area not found');
  return (await res.json()) as { page: AreaPage; all: AreaLink[] };
};
