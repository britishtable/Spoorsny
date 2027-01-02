import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, signOut, type StoredSession } from '$lib/account/session';
import { lastOwnProfile, loadProfile, statsLine } from './profile';

const stats = { hikes: 12, distanceM: 143_400, ascentM: 9200, placesTotal: 31, placesThisYear: 7 };
const none = { hikes: 0, distanceM: 0, ascentM: 0, placesTotal: 0, placesThisYear: 0 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const person = (id: string) => ({ id, displayName: 'Thandi', initials: 'T', mutualFriends: 0, relation: 'NONE', avatarUrl: 'https://media.test/signed', supporter: true });

describe('statsLine', () => {
	it('says each figure in words', () => {
		expect(statsLine(stats)).toEqual(['12 hikes', '143 km recorded', '9,200 m climbed', '31 places, 7 this year']);
	});
	it('one is singular, and a short total keeps its decimal', () => {
		expect(statsLine({ hikes: 1, distanceM: 7440, ascentM: 310, placesTotal: 1, placesThisYear: 0 }))
			.toEqual(['1 hike', '7.4 km recorded', '310 m climbed', '1 place']);
	});
	it('leaves out figures of nothing', () => {
		expect(statsLine(none)).toEqual([]);
		expect(statsLine({ ...none, hikes: 2 })).toEqual(['2 hikes']);
	});
});

describe('loadProfile', () => {
	beforeEach(() => {
		localStorage.clear();
		const s: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' } };
		configureSession({ baseUrl: 'http://srv', storage: { load: () => s, save: () => {}, clear: () => {} }, fetch: (async (input: Request) => {
			const id = new URL(input.url).pathname.split('/')[4];
			if (id === 'gone') return json({ detail: "We couldn't find that person." }, 404);
			if (id === 'logout') return new Response(null, { status: 204 });
			return json({ person: person(id), mine: id === 'u1', stats, places: [] });
		}) as unknown as typeof fetch });
		restoreSession();
	});
	afterEach(() => configureSession({ baseUrl: null }));

	it('keeps the last answer about you, without its link, until you sign out', async () => {
		await loadProfile('u1');
		expect(lastOwnProfile('u1')?.stats).toEqual(stats);
		expect(JSON.stringify({ ...localStorage })).not.toContain('media.test');
		expect(lastOwnProfile('u1')?.person.supporter).toBeUndefined();
		await signOut();
		expect(lastOwnProfile('u1')).toBeNull();
		expect(Object.keys(localStorage).filter((k) => k.startsWith('spoorsny.profile'))).toEqual([]);
	});

	it("never keeps anyone else's", async () => {
		expect((await loadProfile('p1'))?.person.id).toBe('p1');
		expect(Object.keys(localStorage).filter((k) => k.startsWith('spoorsny.profile'))).toEqual([]);
	});

	it('is null when there is none for you', async () => {
		expect(await loadProfile('gone')).toBeNull();
	});
});
