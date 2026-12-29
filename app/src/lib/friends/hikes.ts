/**
 * Friends' hikes: the list on the Friends page, and one hike opened. Other people's hikes need signal and
 * are held in memory only: nothing here is written to the device.
 */
import { get, writable, type Readable } from 'svelte/store';
import { session } from '$lib/account/session';
import type { components } from '$lib/api/schema';
import { formatDistance } from '$lib/map/profile';
import { formatDuration } from '$lib/map/trip-progress';
import { ask, FriendsError, type Person } from './friends';

export type Review = components['schemas']['Review'];

/** One photo of a shared hike. `pin` is [longitude, latitude]; null when it has none, or it lies in a hidden end. */
export interface SharedPhoto {
	id: string; description: string; takenAt: string | null; pin: [number, number] | null;
	width: number; height: number; thumbUrl: string;
}
/** The stored picture of a hike's map: `url` is a link good for a while, and answers 404 once the hike's line has changed. */
export type MapPicture = components['schemas']['MapPicture'];

export interface FriendHike {
	id: string; person: Person; title: string; routeId: string | null; date: string | null;
	distanceM: number | null; ascentM: number | null; durationS: number | null; photoCount: number; firstPhotos: SharedPhoto[];
	/** It has no start and finish time. Absent from a server that shows no such hike to anyone. */
	loggedByHand?: boolean;
	/** Null, or absent from a server that keeps none, when there is none of its line as the reader is shown it. */
	mapPicture?: MapPicture | null;
	/** The map picture comes before the photos. */
	routeFirst?: boolean;
	/** What was said on it, as the reader sees it. Absent from a server that does not count them yet. */
	reactionCount?: number; commentCount?: number; reacted?: boolean;
}
export interface SharedHike extends Omit<FriendHike, 'photoCount' | 'firstPhotos' | 'reactionCount' | 'commentCount' | 'reacted'> {
	description: string; review: Review | null; line: [number, number][][] | null; bbox: [number, number, number, number] | null;
	photos: SharedPhoto[]; mine: boolean;
	/** The line leaves off where the track starts and ends, and the distance and climb are for the part it shows; the time is the whole hike's. */
	endsHidden: boolean;
}
interface Held { hikes: FriendHike[]; next: string | null; loaded: boolean }

const EMPTY: Held = { hikes: [], next: null, loaded: false };
const store = writable<Held>(EMPTY);
/** The friends' hikes loaded so far, newest first. `next` is set while there are more. Cleared on sign-out. */
export const friendsHikes: Readable<Held> = { subscribe: store.subscribe };

// The list belongs to one signed-in user: another user, or none, starts again from nothing.
let owner: string | null = null;
// Before the subscription, which runs at once: with someone already signed in, it sets this.
let more: Promise<void> | null = null;
session.subscribe((u) => {
	const id = u?.id ?? null;
	if (id === owner) return;
	owner = id;
	more = null;
	store.set(EMPTY);
});

type Page = { hikes: FriendHike[]; next: string | null };
async function page(before: string | null): Promise<Page> {
	return (await ask((c) => c.GET('/api/v1/friends/hikes', { params: { query: before ? { before } : {} } }))) as Page;
}

/** Counts first-page loads, so an answer overtaken by a later one (or by signing out) is dropped. */
let latest = 0;

/** The first page, replacing what is held. No signal, or a refusal, throws a FriendsError and keeps what is held. */
export async function loadFriendsHikes(): Promise<void> {
	const mine = ++latest;
	const forUser = owner;
	const p = await page(null);
	if (mine !== latest || forUser !== owner) return;
	more = null;
	store.set({ hikes: p.hikes, next: p.next, loaded: true });
}

/** The next page, once: a second call while one runs waits for the same one. Does nothing when there is no more. */
export function loadMoreFriendsHikes(): Promise<void> {
	if (more) return more;
	const held = get(store);
	if (!held.next) return Promise.resolve();
	const before = held.next;
	const first = latest;
	const forUser = owner;
	const run = (async () => {
		const p = await page(before);
		// The list was started again, or its owner signed out, while this page was on its way.
		if (first !== latest || forUser !== owner) return;
		store.update((h) => {
			const have = new Set(h.hikes.map((x) => x.id));
			return { hikes: [...h.hikes, ...p.hikes.filter((x) => !have.has(x.id))], next: p.next, loaded: true };
		});
	})().finally(() => { if (more === run) more = null; });
	more = run;
	return run;
}

/** Takes one hike out of the list held: one the reader has just reported. */
export function forgetFriendHike(id: string): void {
	store.update((h) => ({ ...h, hikes: h.hikes.filter((x) => x.id !== id) }));
}

/** Takes a person's hikes out of the list held: someone the reader has just blocked or removed. */
export function forgetHikesOf(personId: string): void {
	store.update((h) => ({ ...h, hikes: h.hikes.filter((x) => x.person.id !== personId) }));
}

/**
 * One hike as it is shared with the reader; null when it is not (the server says the same for one that never was).
 * The reader's own comes as their friends are given it, and so not at all while nobody else can open it.
 */
export async function sharedHike(id: string): Promise<SharedHike | null> {
	try {
		return (await ask((c) => c.GET('/api/v1/hikes/{id}/shared', { params: { path: { id }, query: { asFriends: true } } }))) as SharedHike;
	} catch (e) {
		if (e instanceof FriendsError && e.status === 404) return null;
		throw e;
	}
}

/** A link to a photo's full file, good for an hour; null when the reader may not see it. */
export async function fullPhotoUrl(id: string): Promise<string | null> {
	try {
		const signed = (await ask((c) => c.GET('/api/v1/photos/{id}/file', { params: { path: { id }, query: { size: 'full' } } }))) as { url: string };
		return signed.url;
	} catch (e) {
		if (e instanceof FriendsError && e.status === 404) return null;
		throw e;
	}
}

/** "Skeleton Gorge" from the app's route data when the hike follows a route and has no title of its own. */
export function hikeName(h: { title: string; routeId: string | null }, routeTitle: (id: string) => string | null): string {
	const own = h.title.trim();
	if (own) return own;
	return (h.routeId !== null ? routeTitle(h.routeId) : null) ?? 'A hike';
}

const dayFmt = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'long', year: 'numeric' });
/** A hike's day ("2026-07-14") written out ("14 July 2026"), read as a local date. */
export function sharedDay(iso: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
	const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
	return date && !Number.isNaN(date.getTime()) ? dayFmt.format(date) : iso;
}

/** When a hike was walked, beside `today`: "Today", "Yesterday", else its day. The server gives no hour, and it stays unsaid. */
export function walkedWhen(date: string, today: string): string {
	if (date === today) return 'Today';
	const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
	return day(today) - day(date) === 86_400_000 ? 'Yesterday' : sharedDay(date);
}

/** "3 well done · 2 comments", from the parts above zero. */
export function saidLine(h: Pick<FriendHike, 'reactionCount' | 'commentCount'>): string {
	const parts: string[] = [];
	if (h.reactionCount) parts.push(`${h.reactionCount} well done`);
	if (h.commentCount) parts.push(`${h.commentCount} ${h.commentCount === 1 ? 'comment' : 'comments'}`);
	return parts.join(' · ');
}

export interface Figure { label: 'Distance' | 'Climb' | 'Time'; value: string }
type Figures = Pick<FriendHike, 'distanceM' | 'ascentM' | 'durationS'>;
/** The figures a hike has (distance and climb for the part of its track the reader is shown, and the whole time from start to finish), each with its name, in the words a hike's own summary uses. */
export function figures(h: Figures): Figure[] {
	const chips: Figure[] = [];
	if (h.distanceM !== null) chips.push({ label: 'Distance', value: formatDistance(h.distanceM) });
	if (h.ascentM !== null) chips.push({ label: 'Climb', value: `${Math.round(h.ascentM)} m` });
	if (h.durationS !== null && h.durationS > 0) chips.push({ label: 'Time', value: formatDuration(h.durationS) });
	return chips;
}
