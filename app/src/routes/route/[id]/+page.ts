import { error, redirect } from '@sveltejs/kit';
import { base } from '$app/paths';
import { NATIVE } from '$lib/native/flag';
import { currentRouteId, GONE_ROUTES } from '$lib/data/former-ids';
import type { RouteContent } from '$lib/data/types';
import type { PageLoad } from './$types';

export const prerender = !NATIVE;

// Universal, so the native single page app can load a route at run time; the
// web build still runs it at prerender, where fetch serves the generated files.
export const load: PageLoad = async ({ params, fetch }) => {
  // What was never a trail has no route to open: its area instead.
  if (Object.hasOwn(GONE_ROUTES, params.id)) redirect(301, `${base}/area/${GONE_ROUTES[params.id]}`);
  // A retired id's link opens the route that took its place (former-ids.ts), at its readable
  // address in one step.
  const id = currentRouteId(params.id);
  const res = await fetch(`${base}/data/routes/${id}.json`);
  if (!res.ok) error(404, 'Route not found');
  const route = (await res.json()) as RouteContent;
  if (id !== params.id) redirect(301, `${base}/route/${route.slug ?? route.id}`);
  // The id's own address ("osm-way-75481531") forwards to the readable one. Prerendered, that is a
  // page that sends the reader on at once, which a search engine follows as a permanent move.
  if (route.slug && route.slug !== params.id) redirect(308, `${base}/route/${route.slug}`);
  return { route };
};
