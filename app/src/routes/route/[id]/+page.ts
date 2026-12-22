import { error, redirect } from '@sveltejs/kit';
import { base } from '$app/paths';
import { NATIVE } from '$lib/native/flag';
import { currentRouteId } from '$lib/data/former-ids';
import type { RouteContent } from '$lib/data/types';
import type { PageLoad } from './$types';

export const prerender = !NATIVE;

// Universal, so the native single page app can load a route at run time; the
// web build still runs it at prerender, where fetch serves the generated files.
export const load: PageLoad = async ({ params, fetch }) => {
  // A retired id's link opens the route that took its place (former-ids.ts).
  const id = currentRouteId(params.id);
  if (id !== params.id) redirect(301, `${base}/route/${id}`);
  const res = await fetch(`${base}/data/routes/${params.id}.json`);
  if (!res.ok) error(404, 'Route not found');
  return { route: (await res.json()) as RouteContent };
};
