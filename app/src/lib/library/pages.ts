import { get } from 'svelte/store';
import { hikeSummaryHref } from '$lib/hike/summary-view';
import { ownHikes, ownRoutes } from './store';

/** The page of a route to follow: one page, reading the route from ?id=. */
export const routeHref = (base: string, id: string): string => `${base}/routes?id=${encodeURIComponent(id)}`;

/**
 * The page a line is on: that of the hike that owns it (of two that point at it, the one the rule gives it to),
 * or its own as a route to follow. Null for one in neither list.
 */
export function pageOfLine(base: string, id: string): string | null {
  const owner = get(ownHikes).find(({ line }) => line?.id === id);
  if (owner) return hikeSummaryHref(base, owner.hike.id);
  return get(ownRoutes).some((t) => t.id === id) ? routeHref(base, id) : null;
}
