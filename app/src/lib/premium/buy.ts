import { get } from 'svelte/store';
import { session } from '$lib/account/session';
import { askAfterPurchase } from './entitlement';
import { openedStore, openStore, type PlanId, type Store } from './store';

/**
 * Buying and restoring, from the tap to the server's answer. Google saying yes gives nothing by itself:
 * the server asks RevenueCat, and what it answers is what the account has.
 */

export type Outcome =
	| 'premium' // the server says so
	| 'nothing' // the server says this account has nothing (after a restore)
	| 'waiting' // Google said yes, but our server could not be asked yet
	| 'pending' | 'cancelled' | 'elsewhere' | 'offline' | 'failed';

/**
 * A purchase that was begun and not yet heard of from the server: the app may be closed, or Google's sheet
 * lost, half-way through. Looked at once the app next starts. Kept with the account it was for.
 */
const BEGUN_KEY = 'spoorsny.premiumBegun';
/** Google gives the money back for a purchase nobody confirmed within three days. */
const LOOK_FOR_MS = 4 * 24 * 60 * 60 * 1000;
interface Begun { user: string; at: number; once?: boolean }

function begun(): Begun | null {
	try {
		const v = JSON.parse(localStorage.getItem(BEGUN_KEY) ?? 'null');
		return v && typeof v.user === 'string' && typeof v.at === 'number' ? v : null;
	} catch {
		return null;
	}
}
function setBegun(b: Begun | null): void {
	try {
		if (b) localStorage.setItem(BEGUN_KEY, JSON.stringify(b));
		else localStorage.removeItem(BEGUN_KEY);
	} catch { /* private mode: only a purchase cut short is missed, and Restore finds it */ }
}

/** The store, as the signed-in account. Throws when nobody is signed in. */
export async function myStore(): Promise<Store> {
	const id = get(session)?.id;
	if (!id) throw new Error('Signed out');
	const store = await openStore();
	await store.connect(id);
	return store;
}

async function told(user: string): Promise<Outcome> {
	const answer = await askAfterPurchase();
	if (answer === 'elsewhere') { setBegun(null); return 'elsewhere'; }
	if (answer === 'failed') return 'waiting';
	if (answer.state == null) return 'nothing';
	if (begun()?.user === user) setBegun(null);
	return 'premium';
}

export async function buy(id: PlanId, opts: { trial: boolean; from?: PlanId }): Promise<Outcome> {
	const user = get(session)?.id;
	if (!user) return 'failed';
	let store: Store;
	try { store = await myStore(); } catch { return 'failed'; }
	setBegun({ user, at: Date.now() });
	const result = await store.buy(id, opts);
	if (result === 'done') {
		const outcome = await told(user);
		// Google has just said yes, so "nothing" is only our server not having heard yet.
		return outcome === 'nothing' ? 'waiting' : outcome;
	}
	if (result === 'pending') return 'pending';
	// Leaving for the bank's app can close Google's sheet, which reads as cancelled: one more look, next time.
	setBegun(result === 'cancelled' ? { user, at: Date.now(), once: true } : null);
	return result;
}

export async function restore(): Promise<Outcome> {
	const user = get(session)?.id;
	if (!user) return 'failed';
	let store: Store;
	try { store = await myStore(); } catch { return 'failed'; }
	const result = await store.restore();
	return result === 'done' ? told(user) : result;
}

/** After the account is deleted: the store stops asking about it. Never throws. */
export async function leaveStore(): Promise<void> {
	setBegun(null);
	try { await (await openedStore())?.leave(); } catch { /* nothing more can be done from here */ }
}

/** At start-up: finishes a purchase the app was closed in the middle of. Says nothing, and never throws. */
export async function resumePurchase(): Promise<void> {
	const user = get(session)?.id;
	const b = begun();
	if (!user || !b || b.user !== user) return;
	if (Date.now() - b.at >= LOOK_FOR_MS) { setBegun(null); return; }
	const outcome = await restore();
	// Only a real answer ends the looking: with no signal, or no server, the next start looks again.
	if (outcome === 'premium' || outcome === 'elsewhere' || (b.once && outcome === 'nothing')) setBegun(null);
}
