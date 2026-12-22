import { describe, it, expect } from 'vitest';
import { keptTokenStorage, type Keeper } from './kept-session';
import type { StoredSession, TokenStorage } from './session';

const one: StoredSession = {
	accessToken: 'a1', accessExpiresAt: '2030-01-01T00:00:00Z', refreshToken: 'r1',
	user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const }
};
const two: StoredSession = { ...one, accessToken: 'a2', refreshToken: 'r2' };

/** A keeper like the phone's: every call is answered later, and can be made to fail. */
function fakeKeeper(start: Record<string, string> = {}, fail: { get?: boolean; set?: boolean } = {}) {
	const held = new Map(Object.entries(start));
	const calls: string[] = [];
	const keeper: Keeper = {
		async get(key) { if (fail.get) throw new Error('locked'); return held.get(key) ?? null; },
		async set(key, value) { calls.push('set'); if (fail.set) throw new Error('full'); held.set(key, value); },
		async remove(key) { calls.push('remove'); held.delete(key); }
	};
	return { keeper, held, calls };
}
function fakeOld(start: StoredSession | null = null): TokenStorage & { now(): StoredSession | null } {
	let s = start;
	return { load: () => s, save: (v) => { s = v; }, clear: () => { s = null; }, now: () => s };
}
const KEY = 'kaapspoor.session';

describe('a sign-in kept in the phone\'s secure store', () => {
	it('is read once at start and is there for every later load', async () => {
		const { keeper } = fakeKeeper({ [KEY]: JSON.stringify(one) });
		const kept = keptTokenStorage(keeper, fakeOld());
		expect(kept.storage.load()).toBeNull();
		await kept.ready();
		expect(kept.storage.load()).toEqual(one);
	});

	it('is written through on save and can be read back by the next start', async () => {
		const { keeper, held } = fakeKeeper();
		const kept = keptTokenStorage(keeper, fakeOld());
		await kept.ready();
		kept.storage.save(one);
		expect(kept.storage.load()).toEqual(one);
		await kept.settled();
		expect(JSON.parse(held.get(KEY)!)).toEqual(one);
	});

	it('is gone from the store after sign-out, even when the save before it is still on its way', async () => {
		const { keeper, held, calls } = fakeKeeper();
		const kept = keptTokenStorage(keeper, fakeOld());
		await kept.ready();
		kept.storage.save(one);
		kept.storage.clear();
		expect(kept.storage.load()).toBeNull();
		await kept.settled();
		expect(calls).toEqual(['set', 'remove']);
		expect(held.has(KEY)).toBe(false);
	});

	it('keeps the newest of two quick saves', async () => {
		const { keeper, held } = fakeKeeper();
		const kept = keptTokenStorage(keeper, fakeOld());
		await kept.ready();
		kept.storage.save(one);
		kept.storage.save(two);
		await kept.settled();
		expect(JSON.parse(held.get(KEY)!).refreshToken).toBe('r2');
	});

	it('takes over a sign-in saved the old way and removes the old copy', async () => {
		const { keeper, held } = fakeKeeper();
		const old = fakeOld(one);
		const kept = keptTokenStorage(keeper, old);
		await kept.ready();
		expect(kept.storage.load()).toEqual(one);
		expect(JSON.parse(held.get(KEY)!)).toEqual(one);
		expect(old.now()).toBeNull();
	});

	it('leaves the old copy where it is when the store will not take it', async () => {
		const { keeper } = fakeKeeper({}, { set: true });
		const old = fakeOld(one);
		const kept = keptTokenStorage(keeper, old);
		await kept.ready();
		expect(kept.storage.load()).toEqual(one);
		expect(old.now()).toEqual(one);
	});

	it('prefers the store over an old copy, and clears the old copy', async () => {
		const { keeper } = fakeKeeper({ [KEY]: JSON.stringify(two) });
		const old = fakeOld(one);
		const kept = keptTokenStorage(keeper, old);
		await kept.ready();
		expect(kept.storage.load()).toEqual(two);
		expect(old.now()).toBeNull();
	});

	it('starts signed out, without throwing, when the store cannot be read or holds rubbish', async () => {
		const locked = keptTokenStorage(fakeKeeper({}, { get: true }).keeper, fakeOld());
		await expect(locked.ready()).resolves.toBeUndefined();
		expect(locked.storage.load()).toBeNull();
		const rubbish = keptTokenStorage(fakeKeeper({ [KEY]: '{not json' }).keeper, fakeOld());
		await rubbish.ready();
		expect(rubbish.storage.load()).toBeNull();
		const half = keptTokenStorage(fakeKeeper({ [KEY]: JSON.stringify({ accessToken: 'a' }) }).keeper, fakeOld());
		await half.ready();
		expect(half.storage.load()).toBeNull();
	});

	it('stays signed in for this run when a save fails', async () => {
		const { keeper } = fakeKeeper({}, { set: true });
		const kept = keptTokenStorage(keeper, fakeOld());
		await kept.ready();
		kept.storage.save(one);
		await kept.settled();
		expect(kept.storage.load()).toEqual(one);
	});

	it('keeps a sign-in the old way when the store refuses it, so the next start still has it', async () => {
		const fail = { set: true };
		const { keeper } = fakeKeeper({}, fail);
		const old = fakeOld();
		const kept = keptTokenStorage(keeper, old);
		await kept.ready();
		kept.storage.save(one);
		await kept.settled();
		expect(old.now()).toEqual(one);
		const next = keptTokenStorage(keeper, old);
		await next.ready();
		expect(next.storage.load()).toEqual(one);
		// Once the store takes a save again, the old copy goes.
		fail.set = false;
		next.storage.save(two);
		await next.settled();
		expect(old.now()).toBeNull();
	});

	it('leaves nothing behind when sign-out follows a save the store refused', async () => {
		const { keeper } = fakeKeeper({}, { set: true });
		const old = fakeOld();
		const kept = keptTokenStorage(keeper, old);
		await kept.ready();
		kept.storage.save(one);
		kept.storage.clear();
		await kept.settled();
		expect(old.now()).toBeNull();
		const next = keptTokenStorage(keeper, old);
		await next.ready();
		expect(next.storage.load()).toBeNull();
	});

	describe('on Android, where the web view\'s storage is in the phone\'s backup', () => {
		it('a save the store refuses is never kept the old way: signed in for this run only', async () => {
			const { keeper } = fakeKeeper({}, { set: true });
			const old = fakeOld();
			const kept = keptTokenStorage(keeper, old, { fallback: false });
			await kept.ready();
			kept.storage.save(one);
			await kept.settled();
			expect(kept.storage.load()).toEqual(one);
			expect(old.now()).toBeNull();
		});

		it('an old copy the store will not take is still cleared from the web view', async () => {
			const { keeper } = fakeKeeper({}, { set: true });
			const old = fakeOld(one);
			const kept = keptTokenStorage(keeper, old, { fallback: false });
			await kept.ready();
			expect(kept.storage.load()).toEqual(one);
			expect(old.now()).toBeNull();
		});

		it('nativeSessionOptions turns the fallback off', async () => {
			const { NATIVE_KEEP_OPTIONS } = await import('./kept-session');
			expect(NATIVE_KEEP_OPTIONS).toEqual({ fallback: false });
		});
	});
});
