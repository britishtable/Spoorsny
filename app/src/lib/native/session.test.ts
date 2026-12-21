import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const held = new Map<string, unknown>();
vi.mock('@aparajita/capacitor-secure-storage', () => ({
	SecureStorage: {
		get: vi.fn(async (key: string) => held.get(key) ?? null),
		set: vi.fn(async (key: string, data: unknown) => { held.set(key, data); }),
		remove: vi.fn(async (key: string) => held.delete(key))
	}
}));

import { restoreNativeSession } from './session';
import { session, configureSession, signOut } from '$lib/account/session';

const kept = {
	accessToken: 'a1', accessExpiresAt: '2030-01-01T00:00:00Z', refreshToken: 'r1',
	user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const }
};

beforeEach(() => {
	held.clear();
	localStorage.clear();
	configureSession({ baseUrl: null });
});

describe('the phone restoring its sign-in', () => {
	it('is signed in from the secure store once the restore has finished', async () => {
		held.set('kaapspoor.session', JSON.stringify(kept));
		const restoring = restoreNativeSession();
		expect(get(session)).toBeNull();
		await restoring;
		expect(get(session)).toEqual(kept.user);
	});

	it('moves a sign-in out of the web view\'s storage', async () => {
		localStorage.setItem('kaapspoor.session', JSON.stringify(kept));
		await restoreNativeSession();
		expect(get(session)).toEqual(kept.user);
		expect(localStorage.getItem('kaapspoor.session')).toBeNull();
		expect(JSON.parse(held.get('kaapspoor.session') as string)).toEqual(kept);
	});

	it('removes the sign-in from the secure store on sign-out', async () => {
		held.set('kaapspoor.session', JSON.stringify(kept));
		await restoreNativeSession();
		await signOut();
		await vi.waitFor(() => expect(held.has('kaapspoor.session')).toBe(false));
	});
});
