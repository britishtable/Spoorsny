import { derived, get, writable, type Readable } from 'svelte/store';
import type { components } from '$lib/api/schema';
import { api, session } from '$lib/account/session';
import { photoLimit } from '$lib/photos/store';
import { premiumKey } from './kept';

/**
 * Whether the signed-in account has Premium, as the server last said, kept so that it is still known
 * with no signal. Only a fresh answer from the server can take premium away; with no answer the last
 * one stands, for as long as `premiumNow` allows.
 */

export type PremiumAnswer = components['schemas']['PremiumResponse'];
/** `heardAt` is this device's clock, in ms, when the answer arrived. */
export interface Kept { answer: PremiumAnswer; heardAt: number }

/** A subscription that was renewing when last heard of is trusted this long past its date. */
export const RENEWING_ALLOWANCE_MS = 30 * 24 * 60 * 60 * 1000;
const ASK_AGAIN_MS = 60_000;

/**
 * Whether a kept answer still counts as premium at `now` (this device's clock, ms). Never heard, or a
 * free answer: no. A grant with no end: yes. Renewing: until 30 days past its date, so a renewal that
 * happened out of reach costs nothing. Not renewing: until its date.
 *
 * Time is counted from the server's own clock at the moment it answered, so a phone set to the wrong
 * day neither loses premium early nor keeps it late.
 */
export function premiumNow(kept: Kept | null, now: number): boolean {
	if (!kept || kept.answer.premium !== true) return false;
	if (kept.answer.until == null) return true;
	const until = Date.parse(kept.answer.until);
	if (!Number.isFinite(until)) return false;
	const asOf = Date.parse(kept.answer.asOf);
	const serverNow = Number.isFinite(asOf) ? asOf + (now - kept.heardAt) : now;
	return serverNow <= until + (kept.answer.willRenew ? RENEWING_ALLOWANCE_MS : 0);
}

let storage: Storage | null = null;
let clock: () => number = Date.now;

const keptStore = writable<Kept | null>(null);
/** Set again whenever the answer is looked at afresh, so that one which has run out stops counting. */
const lookedAt = writable(0);

/** The last answer for the signed-in account, or null signed out or before the first one. */
export const premiumAnswer: Readable<PremiumAnswer | null> = derived(keptStore, (k) => k?.answer ?? null);
/** The last answer that arrived from the server in this run, for the account signed in. Never one kept from before. */
export interface FreshPremium { userId: string; answer: PremiumAnswer; heardAt: number }
const freshStore = writable<FreshPremium | null>(null);
export const freshPremium: Readable<FreshPremium | null> = { subscribe: freshStore.subscribe };
/** True when the signed-in account counts as premium right now, by premiumNow. */
export const isPremium: Readable<boolean> = derived([keptStore, lookedAt], ([k]) => premiumNow(k, clock()));

function store(): Storage | null {
	if (storage) return storage;
	try { return localStorage; } catch { return null; }
}

function readKept(userId: string): Kept | null {
	try {
		const v = JSON.parse(store()?.getItem(premiumKey(userId)) ?? 'null');
		const ok = v && typeof v.heardAt === 'number' && v.answer && typeof v.answer.premium === 'boolean'
			&& typeof v.answer.asOf === 'string';
		return ok ? { answer: v.answer, heardAt: v.heardAt } : null;
	} catch {
		return null;
	}
}

function writeKept(userId: string, kept: Kept): void {
	try { store()?.setItem(premiumKey(userId), JSON.stringify(kept)); } catch { /* private mode: it lasts until the page closes */ }
}

/** Asks the server. Keeps the old answer on any failure. Never throws. Resolves true when a fresh answer arrived. */
export async function refreshPremium(): Promise<boolean> {
	const id = get(session)?.id;
	const client = id ? api() : null;
	if (!id || !client) return false;
	let data: PremiumAnswer | undefined;
	try {
		const res = await client.GET('/api/v1/me/premium');
		if (!res.response.ok) return false;
		data = res.data;
	} catch {
		return false;
	}
	return keep(id, data);
}

/** How many photos a hike may have, where the answer says. Before the first answer it is what /me said (session.ts). */
function learnPhotoLimit(answer: PremiumAnswer): void {
	const most = answer.limits?.photosPerHike;
	if (typeof most === 'number' && most > 0) photoLimit.set(most);
}

function keep(id: string, data: PremiumAnswer | undefined): data is PremiumAnswer {
	// Signed out, or someone else signed in, while the answer was on its way: it is not theirs.
	if (!data || typeof data.premium !== 'boolean' || get(session)?.id !== id) return false;
	const kept = { answer: data, heardAt: clock() };
	writeKept(id, kept);
	keptStore.set(kept);
	lookedAt.set(clock());
	freshStore.set({ userId: id, ...kept });
	learnPhotoLimit(data);
	return true;
}

/**
 * Makes a region group the account's free offline map. 'refused': it has another, chosen under 30 days ago, and
 * that answer is kept. 'failed': nothing was heard. Never throws.
 */
export async function chooseFreeRegion(group: string): Promise<'ok' | 'refused' | 'failed'> {
	const id = get(session)?.id;
	const client = id ? api() : null;
	if (!id || !client) return 'failed';
	try {
		const { data, error, response } = await client.PUT('/api/v1/me/premium/free-region', { body: { group } });
		// The contract lists no 409 body: it is the account's answer as it stands, under `premium`.
		if (response.status === 409) return keep(id, (error as { premium?: PremiumAnswer } | undefined)?.premium) ? 'refused' : 'failed';
		return response.ok && keep(id, data) ? 'ok' : 'failed';
	} catch {
		return 'failed';
	}
}

/** Shows or hides the supporter badge beside the account's name. False when the server did not say it was done. Never throws. */
export async function showSupporterBadge(show: boolean): Promise<boolean> {
	const id = get(session)?.id;
	const client = id ? api() : null;
	if (!id || !client) return false;
	try {
		const { data, response } = await client.PUT('/api/v1/me/premium/supporter-badge', { body: { show } });
		return response.ok && keep(id, data);
	} catch {
		return false;
	}
}

/**
 * Has the server ask RevenueCat what Google Play holds for the account, and keeps what it answers.
 * `elsewhere`: the subscription belongs to another Spoorsny account. Never throws.
 */
export async function askAfterPurchase(): Promise<PremiumAnswer | 'elsewhere' | 'failed'> {
	const id = get(session)?.id;
	const client = id ? api() : null;
	if (!id || !client) return 'failed';
	try {
		const { data, response } = await client.POST('/api/v1/me/premium/refresh');
		if (response.status === 409) return 'elsewhere';
		return response.ok && keep(id, data) ? data : 'failed';
	} catch {
		return 'failed';
	}
}

/**
 * Wires it to the session: asks on sign-in and when the page comes back to the front (at most once a
 * minute); forgets on sign-out, leaving the account's answer stored for when it signs in again.
 * Returns the way to stop.
 */
export function startPremium(opts: { storage?: Storage; now?: () => number } = {}): () => void {
	storage = opts.storage ?? null;
	clock = opts.now ?? Date.now;
	let current: string | null = null;
	let askedAt = -Infinity;
	const ask = () => { askedAt = clock(); void refreshPremium(); };
	const stopSession = session.subscribe((u) => {
		const id = u?.id ?? null;
		if (id === current) return;
		current = id;
		freshStore.set(null);
		const kept = id ? readKept(id) : null;
		keptStore.set(kept);
		// With no signal a subscriber still has Premium's number of photos.
		if (kept && premiumNow(kept, clock())) learnPhotoLimit(kept.answer);
		lookedAt.set(clock());
		if (id) ask();
	});
	const onVisible = () => {
		if (document.visibilityState !== 'visible' || !current) return;
		lookedAt.set(clock());
		if (clock() - askedAt >= ASK_AGAIN_MS) ask();
	};
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		stopSession();
		document.removeEventListener('visibilitychange', onVisible);
		freshStore.set(null);
		keptStore.set(null);
	};
}
