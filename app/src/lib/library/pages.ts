import { get } from 'svelte/store';
import { hikeSummaryHref } from '$lib/hike/summary-view';
import { ownHikes, ownRoutes } from './store';

/** The page of a route to follow: one page, reading the route from ?id=. */
export const routeHref = (base: string, id: string): string => `${base}/routes?id=${encodeURIComponent(id)}`;

/**
 * The page a line is on: its hike's, or its own as a route to follow. Null for one that is neither's.
 */
export function pageOfLine(base: string, id: string): string | null {
  const owner = get(ownHikes).find(({ hike }) => hike.line?.fileId === id);
  if (owner) return hikeSummaryHref(base, owner.hike.id);
  return get(ownRoutes).some((t) => t.id === id) ? routeHref(base, id) : null;
}
