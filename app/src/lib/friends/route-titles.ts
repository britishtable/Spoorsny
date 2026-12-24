/**
 * Route names from the app's own route list, for a friend's hike that follows a route and has no title of
 * its own. Read once; until then, and when it cannot be had, a route has no name here.
 */
import { writable, type Readable } from 'svelte/store';
import { base } from '$app/paths';
import { currentRouteId } from '$lib/data/former-ids';

const store = writable<(id: string) => string | null>(() => null);
/** Looks a route's name up by id; null for one it does not know. */
export const routeTitles: Readable<(id: string) => string | null> = { subscribe: store.subscribe };

let asked: Promise<void> | null = null;
/** Reads the route list, once. Quiet on failure: a later call tries again. */
export function loadRouteTitles(): Promise<void> {
	asked ??= (async () => {
		try {
			const res = await fetch(`${base}/data/routes-index.json`);
			if (!res.ok) throw new Error(String(res.status));
			const titles = new Map<string, string>();
			for (const r of (await res.json()) as { id: string; title: string }[]) titles.set(r.id, r.title);
			store.set((id) => titles.get(currentRouteId(id)) ?? null);
		} catch {
			asked = null;
		}
	})();
	return asked;
}
