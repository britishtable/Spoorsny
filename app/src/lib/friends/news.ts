/**
 * What friends have said on the reader's own hikes since they last looked. A dot and a short list in the app,
 * and nothing else: no email, no notification. Held in memory only.
 */
import { derived, get, writable, type Readable } from 'svelte/store';
import { api, session } from '$lib/account/session';
import type { Person } from './friends';
import { firstName, nameList } from './social';

/** `people` is at most three of those who said it, newest first. */
export interface HikeNews {
	hikeId: string; title: string; routeId: string | null; newReactions: number; newComments: number; people: Person[];
}

const store = writable<HikeNews[]>([]);
/** The reader's hikes with something new, newest first. */
export const hikeNews: Readable<HikeNews[]> = { subscribe: store.subscribe };
export const newsCount: Readable<number> = derived(store, (n) => n.length);

/** Counts what changes the list, so an answer overtaken by a later one, or by a look, is dropped. */
let latest = 0;

// The news belongs to one signed-in user: another user, or none, starts again from nothing.
let owner: string | null = null;
session.subscribe((u) => {
	const id = u?.id ?? null;
	if (id === owner) return;
	owner = id;
	latest++;
	store.set([]);
});

/** Quiet on failure: what was last known stays. */
export async function refreshNews(): Promise<void> {
	const c = api();
	if (!c || !get(session)) return;
	const mine = ++latest;
	try {
		const res = await c.GET('/api/v1/activity');
		if (mine === latest && res.response.ok && Array.isArray(res.data)) store.set(res.data as HikeNews[]);
	} catch {
		// No signal: the next refresh asks again.
	}
}

/** The reader has looked at this hike: its news goes at once. Told to the server quietly; if that fails it comes back. */
export async function markSeen(hikeId: string): Promise<void> {
	const c = api();
	if (!c || !get(session)) return;
	latest++;
	store.update((n) => n.filter((x) => x.hikeId !== hikeId));
	try {
		await c.POST('/api/v1/hikes/{id}/activity/seen', { params: { path: { id: hikeId } } });
	} catch {
		// Not told: the hike is news again on the next refresh.
	}
}

/** "Sam and Thandi commented on Skeleton Gorge", "Sam said well done on ...", or "3 new on ..." when both. */
export function newsLine(n: HikeNews, name: string): string {
	if (n.newReactions > 0 && n.newComments > 0) return `${n.newReactions + n.newComments} new on ${name}`;
	const names = n.people.map((p) => firstName(p.displayName));
	// One person says well done once, so those are counted; one person may comment often, so those are only named.
	return n.newReactions > 0
		? `${nameList(names, n.newReactions)} said well done on ${name}`
		: `${names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : nameList(names, names.length)} commented on ${name}`;
}
