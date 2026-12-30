/**
 * Route names from the app's own route list, for a friend's hike that follows a route and has no title of
 * its own, and the region each route is in, for the Hikes list. Read once; until then, and when it cannot be
 * had, a route has neither here.
 */
import { writable, type Readable } from 'svelte/store';
import { base } from '$app/paths';
import { currentRouteId } from '$lib/data/former-ids';
import type { RouteIndexEntry } from '$lib/data/types';
import { regionContaining } from '$lib/map/region';

const store = writable<(id: string) => string | null>(() => null);
/** Looks a route's name up by id; null for one it does not know. */
export const routeTitles: Readable<(id: string) => string | null> = { subscribe: store.subscribe };

const regions = writable<(id: string) => string | null>(() => null);
/** Looks up the id of the region a route is in; null for one it does not know, or that has no place. */
export const routeRegions: Readable<(id: string) => string | null> = { subscribe: regions.subscribe };

type Listed = Pick<RouteIndexEntry, 'id' | 'title' | 'coords'>;

let asked: Promise<void> | null = null;
/** Reads the route list, once. Quiet on failure: a later call tries again. */
export function loadRouteTitles(): Promise<void> {
	asked ??= (async () => {
		try {
			const res = await fetch(`${base}/data/routes-index.json`);
			if (!res.ok) throw new Error(String(res.status));
			const routes = new Map<string, Listed>();
			for (const r of (await res.json()) as Listed[]) routes.set(r.id, r);
			store.set((id) => routes.get(currentRouteId(id))?.title ?? null);
			regions.set((id) => {
				const at = routes.get(currentRouteId(id))?.coords;
				return at ? (regionContaining(at.lon, at.lat)?.id ?? null) : null;
			});
		} catch {
			asked = null;
		}
	})();
	return asked;
}
