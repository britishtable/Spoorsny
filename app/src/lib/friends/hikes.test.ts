import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, signOut, type StoredSession, type TokenStorage } from '$lib/account/session';
import { FriendsError, NETWORK_MESSAGE, type Person } from './friends';
import {
	friendsHikes, loadFriendsHikes, loadMoreFriendsHikes, sharedHike, fullPhotoUrl, hikeName, forgetFriendHike, forgetHikesOf, figures, walkedWhen,
	type FriendHike
} from './hikes';

const BASE = 'http://srv';
const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
const stored = (): StoredSession => ({ accessToken: 'a1', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r1', user });
const storage = (initial: StoredSession | null): TokenStorage => {
	let v = initial;
	return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
};
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sam: Person = { id: 'p1', displayName: 'Sam van Wyk', initials: 'SV', mutualFriends: 0, relation: 'FRIEND' };
const hike = (id: string, over: Partial<FriendHike> = {}): FriendHike => ({
	id, person: sam, title: 'Tokai loop', routeId: null, date: '2026-07-14', distanceM: 12400, ascentM: 860, durationS: 15000,
	photoCount: 0, firstPhotos: [], ...over
});

type Handler = (req: Request) => Response | Promise<Response>;
function signedIn(handler: Handler) {
	const calls: Request[] = [];
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		calls.push(req);
		return handler(req);
	}) as typeof fetch;
	configureSession({ storage: storage(stored()), fetch: f, baseUrl: BASE });
	restoreSession();
	return { calls, line: () => calls.map((c) => `${c.method} ${new URL(c.url).pathname}${new URL(c.url).search}`) };
}

beforeEach(() => configureSession({ storage: storage(null), baseUrl: BASE }));
afterEach(() => vi.restoreAllMocks());

describe("friends' hikes", () => {
	it('firstPageReplacesAndNextAppends', async () => {
		const { line } = signedIn((r) => {
			const before = new URL(r.url).searchParams.get('before');
			return before === 'n1' ? json({ hikes: [hike('h3')], next: null }) : json({ hikes: [hike('h1'), hike('h2')], next: 'n1' });
		});
		expect(get(friendsHikes)).toEqual({ hikes: [], next: null, loaded: false });
		await loadFriendsHikes();
		expect(get(friendsHikes).hikes.map((h) => h.id)).toEqual(['h1', 'h2']);
		expect(get(friendsHikes).next).toBe('n1');
		expect(get(friendsHikes).loaded).toBe(true);
		await loadMoreFriendsHikes();
		expect(get(friendsHikes).hikes.map((h) => h.id)).toEqual(['h1', 'h2', 'h3']);
		expect(get(friendsHikes).next).toBeNull();
		// Nothing more to ask for.
		await loadMoreFriendsHikes();
		expect(line()).toEqual(['GET /api/v1/friends/hikes', 'GET /api/v1/friends/hikes?before=n1']);
		// Loading the first page again replaces what is held.
		await loadFriendsHikes();
		expect(get(friendsHikes).hikes.map((h) => h.id)).toEqual(['h1', 'h2']);
	});

	it('loadMoreTwiceAtOnceAsksOnce', async () => {
		const answers: ((r: Response) => void)[] = [];
		let first = true;
		const { line } = signedIn(() => {
			if (first) { first = false; return json({ hikes: [hike('h1')], next: 'n1' }); }
			return new Promise<Response>((resolve) => answers.push(resolve));
		});
		await loadFriendsHikes();
		const a = loadMoreFriendsHikes();
		const b = loadMoreFriendsHikes();
		await new Promise((r) => setTimeout(r, 0));
		expect(answers).toHaveLength(1);
		answers[0](json({ hikes: [hike('h2')], next: null }));
		await Promise.all([a, b]);
		expect(get(friendsHikes).hikes.map((h) => h.id)).toEqual(['h1', 'h2']);
		expect(line()).toHaveLength(2);
	});

	it('noSignalKeepsWhatIsHeldAndThrowsTheSentence', async () => {
		let online = true;
		signedIn(() => { if (!online) throw new TypeError('offline'); return json({ hikes: [hike('h1')], next: 'n1' }); });
		await loadFriendsHikes();
		online = false;
		const first = await loadFriendsHikes().catch((e) => e);
		expect(first).toBeInstanceOf(FriendsError);
		expect(first.message).toBe(NETWORK_MESSAGE);
		const more = await loadMoreFriendsHikes().catch((e) => e);
		expect(more.message).toBe(NETWORK_MESSAGE);
		expect(get(friendsHikes)).toEqual({ hikes: [hike('h1')], next: 'n1', loaded: true });
	});

	it('a refusal from the server throws its words and keeps what is held', async () => {
		signedIn(() => json({ detail: 'Verify your email address first.' }, 403));
		const e = await loadFriendsHikes().catch((x) => x);
		expect(e).toBeInstanceOf(FriendsError);
		expect(e.message).toBe('Verify your email address first.');
		expect(e.status).toBe(403);
		expect(get(friendsHikes).loaded).toBe(false);
	});

	it('signOutClearsTheList', async () => {
		signedIn((r) => new URL(r.url).pathname.endsWith('/logout') ? new Response(null, { status: 204 }) : json({ hikes: [hike('h1')], next: 'n1' }));
		await loadFriendsHikes();
		expect(get(friendsHikes).hikes).toHaveLength(1);
		await signOut();
		expect(get(friendsHikes)).toEqual({ hikes: [], next: null, loaded: false });
	});

	it('an answer that comes back after sign-out is dropped', async () => {
		const answers: ((r: Response) => void)[] = [];
		signedIn((r) => new URL(r.url).pathname.endsWith('/logout')
			? new Response(null, { status: 204 }) : new Promise<Response>((resolve) => answers.push(resolve)));
		const loading = loadFriendsHikes();
		await new Promise((r) => setTimeout(r, 0));
		await signOut();
		answers[0](json({ hikes: [hike('h1')], next: null }));
		await loading.catch(() => {});
		expect(get(friendsHikes).hikes).toEqual([]);
	});

	it('forgetting a hike, or a person, takes them out of the list held', async () => {
		const other: Person = { ...sam, id: 'p2', displayName: 'Zola' };
		signedIn(() => json({ hikes: [hike('h1'), hike('h2', { person: other }), hike('h3')], next: null }));
		await loadFriendsHikes();
		forgetFriendHike('h1');
		expect(get(friendsHikes).hikes.map((h) => h.id)).toEqual(['h2', 'h3']);
		forgetHikesOf('p1');
		expect(get(friendsHikes).hikes.map((h) => h.id)).toEqual(['h2']);
	});

	it('sharedHike404IsNull', async () => {
		const { line } = signedIn((r) => new URL(r.url).pathname.includes('/gone/')
			? json({ detail: "We couldn't find that hike." }, 404)
			: json({ ...hike('h1'), description: 'Up', review: null, line: null, bbox: null, photos: [], mine: false, endsHidden: false }));
		expect(await sharedHike('gone')).toBeNull();
		expect((await sharedHike('h1'))?.description).toBe('Up');
		expect(line()).toEqual(['GET /api/v1/hikes/gone/shared?asFriends=true', 'GET /api/v1/hikes/h1/shared?asFriends=true']);
	});

	it('sharedHike with no signal throws the sentence', async () => {
		signedIn(() => { throw new TypeError('offline'); });
		await expect(sharedHike('h1')).rejects.toThrow(NETWORK_MESSAGE);
	});

	it('fullPhotoUrl asks for the full size and gives the link, or null when it may not be seen', async () => {
		const { line } = signedIn((r) => new URL(r.url).pathname.includes('/ph2/')
			? json({ detail: 'Not Found' }, 404) : json({ url: 'https://media.test/full', headers: {}, expiresAt: '2026-12-24T12:00:00Z' }));
		expect(await fullPhotoUrl('ph1')).toBe('https://media.test/full');
		expect(await fullPhotoUrl('ph2')).toBeNull();
		expect(line()[0]).toBe('GET /api/v1/photos/ph1/file?size=full');
	});

	it('hikeName: its own title, else its route, else "A hike"', () => {
		const titles = (id: string) => (id === 'skeleton-gorge' ? 'Skeleton Gorge' : null);
		expect(hikeName({ title: 'Sunday walk', routeId: 'skeleton-gorge' }, titles)).toBe('Sunday walk');
		expect(hikeName({ title: '  ', routeId: 'skeleton-gorge' }, titles)).toBe('Skeleton Gorge');
		expect(hikeName({ title: '', routeId: 'unknown' }, titles)).toBe('A hike');
		expect(hikeName({ title: '', routeId: null }, titles)).toBe('A hike');
	});

	it('nothingIsWrittenToStorage', async () => {
		signedIn((r) => new URL(r.url).pathname.includes('/shared')
			? json({ ...hike('h1'), description: '', review: null, line: [[[18.4, -33.9], [18.5, -34]]], bbox: [18.4, -34, 18.5, -33.9], photos: [], mine: false, endsHidden: false })
			: json({ hikes: [hike('h1')], next: 'n1' }));
		const setItem = vi.spyOn(Storage.prototype, 'setItem');
		const open = vi.spyOn(indexedDB, 'open');
		await loadFriendsHikes();
		await loadMoreFriendsHikes();
		await sharedHike('h1');
		expect(setItem).not.toHaveBeenCalled();
		expect(open).not.toHaveBeenCalled();
	});
});

describe('figures', () => {
	it('distance, climb and time, in that order', () => {
		expect(figures(hike('h1'))).toEqual([
			{ label: 'Distance', value: '12.4 km' }, { label: 'Climb', value: '860 m' }, { label: 'Time', value: '4 h 10' }]);
	});
	it('leaves out what a hike does not have', () => {
		expect(figures(hike('h1', { ascentM: null })).map((f) => f.label)).toEqual(['Distance', 'Time']);
		expect(figures(hike('h1', { durationS: 0 })).map((f) => f.label)).toEqual(['Distance', 'Climb']);
		expect(figures(hike('h1', { distanceM: null, ascentM: null, durationS: null }))).toEqual([]);
	});
});

describe('walkedWhen', () => {
	it('today, yesterday, then the day itself', () => {
		expect(walkedWhen('2026-07-14', '2026-07-14')).toBe('Today');
		expect(walkedWhen('2026-07-13', '2026-07-14')).toBe('Yesterday');
		expect(walkedWhen('2026-07-12', '2026-07-14')).toBe('12 July 2026');
	});
	it('across the end of a month and of a year', () => {
		expect(walkedWhen('2026-02-28', '2026-03-01')).toBe('Yesterday');
		expect(walkedWhen('2025-12-31', '2026-01-01')).toBe('Yesterday');
	});
	it('a day still to come is that day', () => {
		expect(walkedWhen('2026-07-15', '2026-07-14')).toBe('15 July 2026');
	});
});

describe('opening the list when already signed in', () => {
	it('loads with a sign-in restored before it', async () => {
		vi.resetModules();
		const fresh = await import('$lib/account/session');
		fresh.configureSession({ storage: storage(stored()), baseUrl: BASE });
		fresh.restoreSession();
		const list = await import('./hikes');
		expect(get(list.friendsHikes)).toEqual({ hikes: [], next: null, loaded: false });
	});
});
