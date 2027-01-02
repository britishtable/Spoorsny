import { derived, get, writable, type Readable } from 'svelte/store';
import { api, session } from '$lib/account/session';

export type Relation = 'NONE' | 'FRIEND' | 'REQUEST_SENT' | 'REQUEST_RECEIVED';
/** `avatarUrl` is a link to their picture, good for a while; none when they have no picture. */
export interface Person { id: string; displayName: string; initials: string; mutualFriends: number; relation: Relation; avatarUrl?: string | null; supporter?: boolean }
export interface FriendRequest { id: string; person: Person; sentAt: string }
export interface Overview { friends: Person[]; incoming: FriendRequest[]; outgoing: FriendRequest[] }

export const NETWORK_MESSAGE = "Can't reach Spoorsny right now. Check your signal and try again.";
const FALLBACK_MESSAGE = 'Something went wrong. Try again.';

/** An error whose message is ready to show. */
export class FriendsError extends Error {
	/** The HTTP status, when the server answered. */
	status?: number;
	/** The problem's own type, where the server gives one: what tells apart two refusals with the same status. */
	type?: string;
	constructor(message: string, status?: number, type?: string) {
		super(message);
		this.status = status;
		this.type = type;
		this.name = 'FriendsError';
	}
}

const overviewStore = writable<Overview | null>(null);
/** The friends, and the requests each way. Null until first loaded, and again after sign-out. Kept in memory only. */
export const overview: Readable<Overview | null> = { subscribe: overviewStore.subscribe };
export const incomingCount: Readable<number> = derived(overviewStore, (o) => o?.incoming.length ?? 0);

const offlineStore = writable(false);
/** True when the last refresh could not reach the server: the overview is then what was last known. */
export const friendsOffline: Readable<boolean> = { subscribe: offlineStore.subscribe };

// The overview belongs to one signed-in user: another user, or none, starts again from nothing.
let owner: string | null = null;
session.subscribe((u) => {
	const id = u?.id ?? null;
	if (id === owner) return;
	owner = id;
	overviewStore.set(null);
	offlineStore.set(false);
});

/** Counts refreshes, so that an answer overtaken by a later refresh is dropped. */
let latest = 0;

/**
 * Loads the overview. Quiet on failure: the last one stays, and `friendsOffline` says when it is out of
 * date. A server that answers with an error is as out of reach as no signal.
 */
export async function refreshFriends(): Promise<void> {
	const c = api();
	const id = get(session)?.id;
	if (!c || !id) return;
	const mine = ++latest;
	let ok = false;
	let data: Overview | undefined;
	try {
		const res = await c.GET('/api/v1/friends');
		ok = res.response.ok && !!res.data;
		data = res.data;
	} catch {
		ok = false;
	}
	if (mine !== latest || id !== owner) return;
	offlineStore.set(!ok);
	if (ok && data) overviewStore.set(data);
}

type Answer = { data?: unknown; error?: unknown; response: Response };

function detailOf(error: unknown): string {
	const detail = (error as { detail?: unknown } | undefined)?.detail;
	return typeof detail === 'string' && detail ? detail : FALLBACK_MESSAGE;
}

function typeOf(error: unknown): string | undefined {
	const type = (error as { type?: unknown } | undefined)?.type;
	return typeof type === 'string' ? type : undefined;
}

/** Makes a signed-in call and returns its body; a server `detail`, or no signal, becomes a FriendsError. */
export async function ask(call: (c: NonNullable<ReturnType<typeof api>>) => Promise<Answer>): Promise<unknown> {
	const c = api();
	if (!c || !get(session)) throw new FriendsError("You're not signed in.");
	let res: Answer;
	try {
		res = await call(c);
	} catch {
		throw new FriendsError(NETWORK_MESSAGE);
	}
	if (!res.response.ok) throw new FriendsError(detailOf(res.error), res.response.status, typeOf(res.error));
	return res.data;
}

/** A write: when it has gone through, the overview is brought up to date. */
async function write(call: (c: NonNullable<ReturnType<typeof api>>) => Promise<Answer>): Promise<unknown> {
	const data = await ask(call);
	await refreshFriends();
	return data;
}

/** People whose names match, from 3 letters. Only people who switched search on can be found. */
export async function searchPeople(q: string): Promise<Person[]> {
	return (await ask((c) => c.GET('/api/v1/people/search', { params: { query: { q } } }))) as Person[];
}

/** Asks to be friends. The answer is the person as now related: FRIEND when they had already asked. */
export async function sendRequest(userId: string): Promise<Person> {
	return (await write((c) => c.POST('/api/v1/friends/requests', { body: { userId } }))) as Person;
}

export async function acceptRequest(id: string): Promise<void> {
	await write((c) => c.POST('/api/v1/friends/requests/{id}/accept', { params: { path: { id } } }));
}

export async function declineRequest(id: string): Promise<void> {
	await write((c) => c.POST('/api/v1/friends/requests/{id}/decline', { params: { path: { id } } }));
}

/** Takes back a request that was sent. */
export async function cancelRequest(id: string): Promise<void> {
	await write((c) => c.DELETE('/api/v1/friends/requests/{id}', { params: { path: { id } } }));
}

export async function removeFriend(userId: string): Promise<void> {
	await write((c) => c.DELETE('/api/v1/friends/{userId}', { params: { path: { userId } } }));
}

export type ReportReason = 'SPAM' | 'ABUSE' | 'PHOTO' | 'LOCATION' | 'OTHER';
/** What is being reported: a person, a hike (or its review), a photo or a comment. `label` is how the dialog names it. */
export interface ReportTarget { type: 'USER' | 'HIKE' | 'PHOTO' | 'COMMENT'; id: string; label: string }
export interface BlockedPerson { id: string; displayName: string; initials: string }

/** The reasons, in the words the report dialog and the admin page both use. */
export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
	{ value: 'SPAM', label: 'Spam' },
	{ value: 'ABUSE', label: 'Abuse or harassment' },
	{ value: 'PHOTO', label: 'Inappropriate photo' },
	{ value: 'LOCATION', label: "Reveals someone's location" },
	{ value: 'OTHER', label: 'Something else' }
];

/** What a block takes away for good. In the same words wherever a block is offered. */
export const BLOCK_REMOVES = "What each of you said on the other's hikes is removed for good.";
/** What every confirmation of a block asks. */
export const blockQuestion = (displayName: string): string =>
	`Block ${displayName}? You'll stop being friends. Neither of you can find the other, and you stop seeing their reviews. ${BLOCK_REMOVES} They won't be told.`;

/** Blocks someone: they stop being a friend, and neither sees the other. The overview is brought up to date. */
export async function blockPerson(userId: string): Promise<void> {
	await write((c) => c.PUT('/api/v1/blocks/{userId}', { params: { path: { userId } } }));
}

export async function unblockPerson(userId: string): Promise<void> {
	await ask((c) => c.DELETE('/api/v1/blocks/{userId}', { params: { path: { userId } } }));
}

export async function loadBlocked(): Promise<BlockedPerson[]> {
	return (await ask((c) => c.GET('/api/v1/blocks'))) as BlockedPerson[];
}

/** Tells the admins about a person, a hike, a review or a photo. The person reported is not told who reported them. */
export async function reportContent(target: ReportTarget, reason: ReportReason, note: string): Promise<void> {
	const text = note.trim();
	await ask((c) => c.POST('/api/v1/content-reports', {
		body: { targetType: target.type, targetId: target.id, reason, ...(text ? { note: text } : {}) }
	}));
}
