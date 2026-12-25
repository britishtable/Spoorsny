/**
 * What friends have said on the reader's own hikes: what is new since they last looked, and what they have seen. A dot
 * and a short list in the app, and nothing else: no email, no notification. Held in memory only; the server keeps
 * nothing more for it than the hikes and what was said on them, so a hike stays listed for as long as both stand.
 */
import { derived, get, writable, type Readable } from 'svelte/store';
import { api, session } from '$lib/account/session';
import type { Person } from './friends';
import { firstName, nameList } from './social';

/** `people` is at most three: of those who said what is new, or of everyone when nothing is; none when only the reader spoke. */
export interface HikeNews {
	hikeId: string; title: string; routeId: string | null; newReactions: number; newComments: number; people: Person[];
	/** False while nobody else can open it: it was set to Just me since. */
	shared: boolean;
	/** All that is there, as the reader sees it on the hike. */
	reactionCount: number; commentCount: number;
}

const store = writable<HikeNews[]>([]);
const isNew = (n: HikeNews) => n.newReactions + n.newComments > 0;
/** The reader's shared hikes with something new, newest first. */
export const hikeNews: Readable<HikeNews[]> = derived(store, (all) => all.filter((n) => n.shared && isNew(n)));
/** Those where someone else has said something, all of it seen. */
export const seenNews: Readable<HikeNews[]> = derived(store, (all) => all.filter((n) => n.shared && !isNew(n) && n.people.length > 0));
/** What was said on each hike, by the hike's id. A hike nobody spoke on is not in it. */
export const saidOnHikes: Readable<Map<string, HikeNews>> = derived(store, (all) => new Map(all.map((n) => [n.hikeId, n])));
export const newsCount: Readable<number> = derived(hikeNews, (n) => n.length);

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
		const res = await c.GET('/api/v1/activity/hikes');
		if (mine === latest && res.response.ok && Array.isArray(res.data)) store.set(res.data as HikeNews[]);
	} catch {
		// No signal: the next refresh asks again.
	}
}

/** The reader has looked at this hike: it is no longer new, at once. Told to the server quietly; if that fails it comes back as new. */
export async function markSeen(hikeId: string): Promise<void> {
	const c = api();
	if (!c || !get(session)) return;
	latest++;
	store.update((n) => n.map((x) => (x.hikeId === hikeId ? { ...x, newReactions: 0, newComments: 0 } : x)));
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
