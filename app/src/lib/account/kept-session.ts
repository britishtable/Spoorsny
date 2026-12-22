import type { StoredSession, TokenStorage } from './session';

/**
 * A sign-in kept in the phone's secure store (Android's Keystore, the iPhone's Keychain) rather
 * than in the web view's storage.
 *
 * The secure store answers later and the session code asks at once, so the sign-in is read once
 * at start (`ready`) and held here; saves and sign-outs change what is held straight away and are
 * written through behind, one at a time and in order, so a sign-out can never be overtaken by the
 * save before it.
 */
export interface Keeper {
	get(key: string): Promise<string | null>;
	set(key: string, value: string): Promise<void>;
	remove(key: string): Promise<void>;
}

const KEY = 'kaapspoor.session';

function parse(raw: string | null): StoredSession | null {
	if (!raw) return null;
	try {
		const s = JSON.parse(raw) as StoredSession;
		return s && s.accessToken && s.refreshToken && s.user ? s : null;
	} catch {
		return null;
	}
}

/**
 * @param keeper the secure store
 * @param old where a sign-in was kept before (the web view's storage): taken over once, then cleared
 */
/**
 * `fallback`: whether a sign-in the store refuses is kept the old way (the web view's storage) so
 * the next start still has it. Off on Android, where the web view's storage is in the phone's
 * backup and a token must never travel: a refused sign-in lasts this run only.
 */
export interface KeepOptions { fallback: boolean }
export const NATIVE_KEEP_OPTIONS: KeepOptions = { fallback: false };

export function keptTokenStorage(keeper: Keeper, old: TokenStorage, opts: KeepOptions = { fallback: true }): {
	storage: TokenStorage;
	/** Resolves once the kept sign-in has been read. Never rejects. */
	ready(): Promise<void>;
	/** Resolves once every write so far has been tried. Never rejects. */
	settled(): Promise<void>;
} {
	let held: StoredSession | null = null;
	let writes: Promise<void> = Promise.resolve();
	const write = (job: () => Promise<void>) => {
		writes = writes.then(job).catch(() => {});
	};
	const oldCopy = () => { try { return old.load(); } catch { return null; } };
	const dropOld = () => { try { old.clear(); } catch { /* nothing to clear */ } };

	async function read(): Promise<void> {
		let kept: StoredSession | null = null;
		try { kept = parse(await keeper.get(KEY)); } catch { /* locked or unavailable: fall to the old copy */ }
		if (kept) {
			held = kept;
			dropOld();
			return;
		}
		const before = oldCopy();
		if (!before) return;
		held = before;
		try {
			await keeper.set(KEY, JSON.stringify(before));
			dropOld();
		} catch {
			// The old copy stays, so the sign-in is not lost, unless it may not stay where backup reaches.
			if (!opts.fallback) dropOld();
		}
	}
	let reading: Promise<void> | null = null;

	return {
		storage: {
			load: () => held,
			save(s) {
				held = s;
				// A store that refuses the save must not cost the sign-in at the next start: it is
				// kept the old way until the store takes one.
				write(() => keeper.set(KEY, JSON.stringify(s)).then(dropOld, () => {
					if (!opts.fallback) return dropOld(); // this run only
					try { old.save(s); } catch { /* this run only */ }
				}));
			},
			clear() {
				held = null;
				dropOld();
				// Again after the writes before it: a refused save puts an old copy back.
				write(() => keeper.remove(KEY).finally(dropOld));
			}
		},
		ready: () => (reading ??= read().catch(() => {})),
		settled: () => writes
	};
}
