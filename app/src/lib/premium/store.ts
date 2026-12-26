import { NATIVE } from '$lib/native/flag';

/**
 * Buying through Google Play, as the rest of the app sees it. The plugin behind it
 * (native/play-store.ts) is in the Android build alone, and is used only when that build was made with
 * RevenueCat's public key (VITE_REVENUECAT_ANDROID_KEY). Without both, `BUYING` is false and nothing
 * about buying is shown anywhere: that is the website, always, and the app until the key is set.
 */

/** The base plans of the subscription `premium` in Google Play. */
export type PlanId = 'yearly' | 'monthly' | 'yearly-tester';

/** A plan as Google sells it to this person now. Prices are Google's own words, never ours. */
export interface StorePlan {
	id: PlanId;
	/** "R 399,00", for the plan's whole period. */
	price: string;
	/** What a yearly plan comes to a month, or null when the store doesn't say. */
	perMonth: string | null;
	/** How many days are free first; null when Google offers this person no free week. */
	trialDays: number | null;
}

/**
 * `elsewhere`: this Google account's subscription belongs to another Spoorsny account.
 * `pending`: Google is waiting for the money. `done` means Google said yes; the server says what that gives.
 */
export type StoreResult = 'done' | 'cancelled' | 'pending' | 'elsewhere' | 'offline' | 'failed';

export interface Store {
	/** Says whose purchases these are: the account's id and nothing else. Call before anything below. */
	connect(userId: string): Promise<void>;
	/** The account is gone: asks nothing more about it. RevenueCat would otherwise make the customer anew. */
	leave(): Promise<void>;
	/** What is for sale. Throws with no signal. */
	plans(): Promise<StorePlan[]>;
	/** Opens Google's own sheet. `trial`: take the free days if there are any. `from`: the plan this replaces. */
	buy(id: PlanId, opts: { trial: boolean; from?: PlanId }): Promise<StoreResult>;
	/** Reads this phone's Google account again. */
	restore(): Promise<StoreResult>;
}

const KEY: unknown = import.meta.env.VITE_REVENUECAT_ANDROID_KEY;

/** RevenueCat's public key for Google Play, or null. Its secret keys start "sk_" and are never the app's. */
export function publicKey(native: boolean, key: unknown): string | null {
	return native && typeof key === 'string' && key.trim().startsWith('goog_') ? key.trim() : null;
}

export const STORE_KEY: string | null = NATIVE ? publicKey(NATIVE, KEY) : null;
export const BUYING: boolean = NATIVE && STORE_KEY !== null;

/** Google Play's page for this subscription: where it is seen, paid for and cancelled. */
export const PLAY_SUBSCRIPTION = 'https://play.google.com/store/account/subscriptions?sku=premium&package=za.spoorsny.app';

let made: Promise<Store> | null = null;
/** The store if something has opened it since the app started. */
export const openedStore = (): Promise<Store> | null => made;
/** Only the Android build has a store; anywhere else this throws, and nothing there calls it. */
export async function openStore(): Promise<Store> {
	if (NATIVE) {
		made ??= import('$lib/native/play-store').then((m) => m.playStore(STORE_KEY ?? ''));
		return made;
	}
	throw new Error('No store here');
}
