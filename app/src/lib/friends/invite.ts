import { get } from 'svelte/store';
import { session } from '$lib/account/session';
import { ask, FriendsError, refreshFriends, type Person } from './friends';

/** Invite links always point at the website, also from the phone: the app's own origin is no use to a friend. */
export const INVITE_ORIGIN = 'https://spoorsny.app';

const HELD_KEY = 'spoorsny.invite';
const KEPT_KEY = (userId: string) => `spoorsny.myInvite:${userId}`;
const HOUR_MS = 3_600_000;
const HELD_MAX_AGE_MS = HOUR_MS;
const REUSE_IF_LEFT_MS = 24 * HOUR_MS;
const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

export interface Invite { token: string; expiresAt: string }

// localStorage when it works; when it does not (private mode), a copy in memory.
const memory = new Map<string, string>();
function read(key: string): string | null {
	try { return localStorage.getItem(key); } catch { return memory.get(key) ?? null; }
}
function write(key: string, value: string): void {
	try { localStorage.setItem(key, value); } catch { memory.set(key, value); }
}
function remove(key: string): void {
	memory.delete(key);
	try { localStorage.removeItem(key); } catch { /* nothing kept to remove */ }
}

export function inviteUrl(token: string): string {
	return `${INVITE_ORIGIN}/f#t=${token}`;
}

/** The token in a link's `#t=…`, or null unless it is 20 to 100 base64url characters. */
export function readInviteToken(hash: string): string | null {
	const t = new URLSearchParams(hash.replace(/^#/, '')).get('t');
	return t !== null && TOKEN.test(t) ? t : null;
}

function kept(userId: string): Invite | null {
	try {
		const v = JSON.parse(read(KEPT_KEY(userId)) ?? 'null');
		return v && typeof v.token === 'string' && typeof v.expiresAt === 'string' ? { token: v.token, expiresAt: v.expiresAt } : null;
	} catch {
		return null;
	}
}

async function make(userId: string): Promise<Invite> {
	const made = (await ask((c) => c.POST('/api/v1/friends/invites'))) as Invite;
	const invite = { token: made.token, expiresAt: made.expiresAt };
	write(KEPT_KEY(userId), JSON.stringify(invite));
	return invite;
}

/** The signed-in person's invite: the one kept, while it has over a day left, else a new one. */
export async function currentInvite(): Promise<Invite> {
	const id = get(session)?.id;
	const have = id ? kept(id) : null;
	if (id && have && Date.parse(have.expiresAt) - Date.now() > REUSE_IF_LEFT_MS) return have;
	return make(id ?? '');
}

/** Kills every link made so far and makes a new one. */
export async function resetInvite(): Promise<Invite> {
	const id = get(session)?.id ?? '';
	await ask((c) => c.DELETE('/api/v1/friends/invites'));
	// The server has dropped the old links: none may be shown or handed out again.
	remove(KEPT_KEY(id));
	try {
		return await make(id);
	} catch (e) {
		throw new OldInviteDropped(e instanceof FriendsError ? e.message : 'Something went wrong. Try again.');
	}
}

/** The old links are dead and no new one could be made. */
export class OldInviteDropped extends FriendsError {
	constructor(message: string) {
		super(message);
		this.name = 'OldInviteDropped';
	}
}

/** Becomes friends with whoever made the link. Throws a FriendsError with the server's sentence. */
export async function redeemInvite(token: string): Promise<Person> {
	const person = (await ask((c) => c.POST('/api/v1/friends/invites/redeem', { body: { token } }))) as Person;
	await refreshFriends();
	return person;
}

/** Keeps an invite across sign-in: the person has to leave the page to make an account. */
export function holdInvite(token: string): void {
	write(HELD_KEY, JSON.stringify({ token, at: Date.now() }));
}

let inFlight: Promise<Person | null> | null = null;

/** Redeems the held invite, if there is a fresh one. It is cleared first, so it is tried once and never for another account. */
export function redeemHeldInvite(): Promise<Person | null> {
	if (inFlight) return inFlight;
	let held: { token?: unknown; at?: unknown } | null = null;
	try { held = JSON.parse(read(HELD_KEY) ?? 'null'); } catch { held = null; }
	remove(HELD_KEY);
	if (!held || typeof held.token !== 'string' || typeof held.at !== 'number' || Date.now() - held.at > HELD_MAX_AGE_MS || !TOKEN.test(held.token)) {
		return Promise.resolve(null);
	}
	const token = held.token;
	inFlight = redeemInvite(token).catch(() => null).finally(() => { inFlight = null; });
	return inFlight;
}
