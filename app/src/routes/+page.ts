import { base } from '$app/paths';
import { NATIVE } from '$lib/native/flag';
import type { AreasFile } from '$lib/data/area-map';
import type { RouteIndexEntry } from '$lib/data/types';
import type { AreaLink } from '$lib/seo/seo';
import type { PageLoad } from './$types';

export const prerender = !NATIVE;

export const load: PageLoad = async ({ fetch }) => {
  const [entries, areas, areaPages] = await Promise.all([
    fetch(`${base}/data/routes-index.json`).then((r) => r.json() as Promise<RouteIndexEntry[]>),
    fetch(`${base}/data/areas.json`).then((r) => r.json() as Promise<AreasFile>),
    // Every area's page, for the plain links at the foot of the list (src/lib/seo/seo.ts).
    fetch(`${base}/data/area-pages.json`).then((r) => (r.ok ? (r.json() as Promise<AreaLink[]>) : []))
  ]);
  return { entries, areas: areas.areas, areaPages };
};
