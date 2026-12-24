import { writable, type Readable } from 'svelte/store';
import { ask } from '$lib/friends/friends';
import { INVITE_ORIGIN } from '$lib/friends/invite';
import { read, remove, write } from '$lib/friends/invite-store';
import { refreshPremium, type PremiumAnswer } from './entitlement';

/**
 * Tester codes: a closed tester opens a link the owner sent, and their account has Premium for the test.
 * The link always points at the website, as an invite link does.
 */

export const HELD_TESTER_KEY = 'spoorsny.testerCode';
const HELD_MAX_AGE_MS = 3_600_000;
const CODE = /^[A-Za-z0-9 -]{6,20}$/;

export function testerUrl(code: string): string {
	return `${INVITE_ORIGIN}/t#c=${code}`;
}

/** The code in a link's `#c=…`, or null unless it is 6 to 20 letters, digits, spaces or hyphens. */
export function readTesterCode(hash: string): string | null {
	const c = new URLSearchParams(hash.replace(/^#/, '')).get('c');
	return c !== null && CODE.test(c) ? c : null;
}

/** Uses the code for the signed-in account. Throws a FriendsError with the server's sentence. */
export async function useTesterCode(code: string): Promise<PremiumAnswer> {
	const answer = (await ask((c) => c.POST('/api/v1/me/premium/tester-code', { body: { code } }))) as PremiumAnswer;
	await refreshPremium();
	return answer;
}

/** Keeps a code across sign-in: the person has to leave the page to make an account. */
export function holdTesterCode(code: string): void {
	write(HELD_TESTER_KEY, JSON.stringify({ code, at: Date.now() }));
}

const welcomeStore = writable<PremiumAnswer | null>(null);
/** The answer to a code that was held through sign-in and has just worked, for the tester page to show once. */
export const testerWelcome: Readable<PremiumAnswer | null> = { subscribe: welcomeStore.subscribe };
export function clearTesterWelcome(): void {
	welcomeStore.set(null);
}

let inFlight: Promise<PremiumAnswer | null> | null = null;

/**
 * Uses the held code, if there is a fresh one. Null when there is none, it is over an hour old, or it
 * failed. It is cleared first, so it is tried once and never for another account.
 */
export function useHeldTesterCode(): Promise<PremiumAnswer | null> {
	if (inFlight) return inFlight;
	let held: { code?: unknown; at?: unknown } | null = null;
	try { held = JSON.parse(read(HELD_TESTER_KEY) ?? 'null'); } catch { held = null; }
	remove(HELD_TESTER_KEY);
	if (!held || typeof held.code !== 'string' || typeof held.at !== 'number' || Date.now() - held.at > HELD_MAX_AGE_MS || !CODE.test(held.code)) {
		return Promise.resolve(null);
	}
	inFlight = useTesterCode(held.code)
		.then((answer) => { welcomeStore.set(answer); return answer; }, () => null)
		.finally(() => { inFlight = null; });
	return inFlight;
}
