/**
 * What there is to tell the reader: what friends have said on their own hikes, that someone commented after them on a
 * friend's hike, and that a friend request of theirs was accepted. Each is new until they have looked at it, and stays
 * listed after. A dot and a short list in the app, and nothing else: no email, no notification. Held in memory only;
 * the server works it out from what stands at that moment, so what is taken back, blocked or ended is gone from here.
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

/** A friend's hike someone commented on after the reader did. `newPeople` have since the reader last looked. */
export interface HikeAnswers {
	hikeId: string; title: string; routeId: string | null; owner: Person;
	/** Others' comments after the reader's first. */
	commentCount: number; newPeople: number; people: Person[];
}
/** Someone who accepted the reader's friend request. */
export interface AcceptedRequest { person: Person; seen: boolean }

const store = writable<HikeNews[]>([]);
const answers = writable<HikeAnswers[]>([]);
const accepted = writable<AcceptedRequest[]>([]);
const isNew = (n: HikeNews) => n.newReactions + n.newComments > 0;
/** The reader's shared hikes with something new, newest first. */
export const hikeNews: Readable<HikeNews[]> = derived(store, (all) => all.filter((n) => n.shared && isNew(n)));
/** Those where someone else has said something, all of it seen. */
export const seenNews: Readable<HikeNews[]> = derived(store, (all) => all.filter((n) => n.shared && !isNew(n) && n.people.length > 0));
/** What was said on each hike, by the hike's id. A hike nobody spoke on is not in it. */
export const saidOnHikes: Readable<Map<string, HikeNews>> = derived(store, (all) => new Map(all.map((n) => [n.hikeId, n])));
export const newAnswers: Readable<HikeAnswers[]> = derived(answers, (all) => all.filter((n) => n.newPeople > 0));
export const seenAnswers: Readable<HikeAnswers[]> = derived(answers, (all) => all.filter((n) => n.newPeople === 0));
/** Hikes with something new: the reader's own, and friends' that they commented on. */
export const newsCount: Readable<number> = derived([hikeNews, newAnswers], ([own, theirs]) => own.length + theirs.length);
export const newlyAccepted: Readable<AcceptedRequest[]> = derived(accepted, (all) => all.filter((a) => !a.seen));
export const acceptedEarlier: Readable<AcceptedRequest[]> = derived(accepted, (all) => all.filter((a) => a.seen));
export const acceptedCount: Readable<number> = derived(newlyAccepted, (a) => a.length);

/** Counts what changes the lists, so an answer overtaken by a later one, or by a look, is dropped. */
let latest = 0;

// The news belongs to one signed-in user: another user, or none, starts again from nothing.
let owner: string | null = null;
session.subscribe((u) => {
	const id = u?.id ?? null;
	if (id === owner) return;
	owner = id;
	latest++;
	store.set([]);
	answers.set([]);
	accepted.set([]);
});

/** Quiet on failure: what was last known stays. */
export async function refreshNews(): Promise<void> {
	const c = api();
	if (!c || !get(session)) return;
	const mine = ++latest;
	const asked = async <T>(call: Promise<{ data?: T; response: Response }>, take: (data: T) => void) => {
		try {
			const res = await call;
			if (mine === latest && res.response.ok && res.data) take(res.data);
		} catch {
			// No signal: the next refresh asks again.
		}
	};
	await Promise.all([
		asked(c.GET('/api/v1/activity/hikes'), (all) => { if (Array.isArray(all)) store.set(all as HikeNews[]); }),
		// A server from before this answers 404: then there is none of it.
		asked(c.GET('/api/v1/activity/friends'), (all) => {
			if (Array.isArray(all.answers)) answers.set(all.answers as HikeAnswers[]);
			if (Array.isArray(all.accepted)) accepted.set(all.accepted as AcceptedRequest[]);
		})
	]);
}

/** The reader has looked at this hike, their own or one they commented on: it is no longer new, at once. Told to the server quietly; if that fails it comes back as new. */
export async function markSeen(hikeId: string): Promise<void> {
	const c = api();
	if (!c || !get(session)) return;
	latest++;
	store.update((n) => n.map((x) => (x.hikeId === hikeId ? { ...x, newReactions: 0, newComments: 0 } : x)));
	answers.update((n) => n.map((x) => (x.hikeId === hikeId ? { ...x, newPeople: 0 } : x)));
	try {
		await c.POST('/api/v1/hikes/{id}/activity/seen', { params: { path: { id: hikeId } } });
	} catch {
		// Not told: the hike is news again on the next refresh.
	}
}

/** The reader has opened the profile of someone who accepted their request. Does nothing when that is no news. */
export async function markAcceptedSeen(personId: string): Promise<void> {
	const c = api();
	if (!c || !get(session) || !get(newlyAccepted).some((a) => a.person.id === personId)) return;
	latest++;
	accepted.update((all) => all.map((a) => (a.person.id === personId ? { ...a, seen: true } : a)));
	try {
		await c.POST('/api/v1/activity/accepted/{userId}/seen', { params: { path: { userId: personId } } });
	} catch {
		// Not told: it is news again on the next refresh.
	}
}

/** "1 request accepted", for what a screen reader is told of the dot. */
export const acceptedWords = (n: number): string => `${n} ${n === 1 ? 'request' : 'requests'} accepted`;

/** "Sam and 2 others commented after you on Skeleton Gorge". */
export const answersLine = (n: HikeAnswers, name: string): string =>
	`${nameList(n.people.map((p) => firstName(p.displayName)), n.newPeople)} commented after you on ${name}`;

/** "Sam and Thandi commented on Skeleton Gorge", "Sam said well done on ...", or "3 new on ..." when both. */
export function newsLine(n: HikeNews, name: string): string {
	if (n.newReactions > 0 && n.newComments > 0) return `${n.newReactions + n.newComments} new on ${name}`;
	const names = n.people.map((p) => firstName(p.displayName));
	// One person says well done once, so those are counted; one person may comment often, so those are only named.
	return n.newReactions > 0
		? `${nameList(names, n.newReactions)} said well done on ${name}`
		: `${names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : nameList(names, names.length)} commented on ${name}`;
}
