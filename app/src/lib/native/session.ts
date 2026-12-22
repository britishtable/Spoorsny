import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { keptTokenStorage, NATIVE_KEEP_OPTIONS, type Keeper } from '$lib/account/kept-session';
import { keepSessionIn, localTokenStorage, restoreSession } from '$lib/account/session';

/** The phone's secure store: Android's Keystore, the iPhone's Keychain. */
const keeper: Keeper = {
	async get(key) {
		const v = await SecureStorage.get(key, false);
		return typeof v === 'string' ? v : v == null ? null : JSON.stringify(v);
	},
	async set(key, value) { await SecureStorage.set(key, value, false); },
	async remove(key) { await SecureStorage.remove(key); }
};

/**
 * Signs the phone in from its secure store. A sign-in left in the web view's storage by an older
 * build is moved across. Resolves when the session is known; never rejects.
 */
export async function restoreNativeSession(): Promise<void> {
	// Never the web view's storage as a fallback: Android backs it up (backup_rules.xml).
	const kept = keptTokenStorage(keeper, localTokenStorage, NATIVE_KEEP_OPTIONS);
	keepSessionIn(kept.storage);
	await kept.ready();
	restoreSession();
}
