import { afterEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, signOut, type StoredSession } from '$lib/account/session';
import { hikeNews, markSeen, newsCount, newsLine, refreshNews, saidOnHikes, seenNews, type HikeNews } from './news';

const person = (displayName: string) => ({ id: displayName, displayName, initials: 'X', mutualFriends: 0, relation: 'FRIEND' as const });
const news = (hikeId: string, over: Partial<HikeNews> = {}): HikeNews =>
	({ hikeId, title: 'Tokai loop', routeId: null, newReactions: 0, newComments: 1, people: [person('Sam van Wyk')], shared: true, reactionCount: 0, commentCount: 1, ...over });

let answer: () => Response | Promise<Response>;
let calls: string[] = [];
function signIn() {
	calls = [];
	let saved: StoredSession | null = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Me', initials: 'M', role: 'USER' }
	};
	configureSession({
		storage: { load: () => saved, save: (s) => { saved = s; }, clear: () => { saved = null; } }, baseUrl: 'http://srv',
		fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = input instanceof Request ? input : new Request(input, init);
			const path = new URL(req.url).pathname;
			calls.push(`${req.method} ${path}`);
			return path === '/api/v1/activity/hikes' ? answer() : new Response(null, { status: 204 });
		}) as typeof fetch
	});
	restoreSession();
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => configureSession({ baseUrl: null }));

describe("what's new on your hikes", () => {
	it('counts hikes, and a failure keeps what was known', async () => {
		signIn();
		answer = () => json([news('h1'), news('h2')]);
		await refreshNews();
		expect(get(newsCount)).toBe(2);
		answer = () => { throw new TypeError('offline'); };
		await refreshNews();
		answer = () => json({ detail: 'no' }, 500);
		await refreshNews();
		expect(get(newsCount)).toBe(2);
	});

	it('is cleared on sign-out, and asks nothing signed out', async () => {
		signIn();
		answer = () => json([news('h1')]);
		await refreshNews();
		await signOut();
		expect(get(hikeNews)).toEqual([]);
		calls = [];
		await refreshNews();
		await markSeen('h1');
		expect(calls).toEqual([]);
	});

	it('a seen hike is kept apart, with what was said on it; one now set to Just me, or only spoken on by the reader, is on neither list', async () => {
		signIn();
		answer = () => json([news('h1'), news('h2', { newComments: 0 }), news('h3', { shared: false }), news('h4', { newComments: 0, people: [] })]);
		await refreshNews();
		expect(get(hikeNews).map((n) => n.hikeId)).toEqual(['h1']);
		expect(get(seenNews).map((n) => n.hikeId)).toEqual(['h2']);
		expect(get(newsCount)).toBe(1);
		expect(get(saidOnHikes).get('h4')?.commentCount).toBe(1);
		await markSeen('h1');
		expect(get(newsCount)).toBe(0);
		expect(get(seenNews).map((n) => n.hikeId)).toEqual(['h1', 'h2']);
	});

	it('markSeen makes it seen at once, and a refresh already on its way does not bring it back', async () => {
		signIn();
		answer = () => json([news('h1'), news('h2')]);
		await refreshNews();
		let release: (r: Response) => void = () => {};
		answer = () => new Promise<Response>((r) => { release = r; });
		const late = refreshNews();
		await new Promise((r) => setTimeout(r, 0));
		const seen = markSeen('h1');
		expect(get(hikeNews).map((n) => n.hikeId)).toEqual(['h2']);
		await seen;
		expect(calls).toContain('POST /api/v1/hikes/h1/activity/seen');
		release(json([news('h1'), news('h2')]));
		await late;
		expect(get(hikeNews).map((n) => n.hikeId)).toEqual(['h2']);
	});
});

describe('newsLine', () => {
	it.each([
		[news('h', { people: [person('Sam van Wyk')], newComments: 3 }), 'Sam commented on Skeleton Gorge'],
		[news('h', { people: [person('Sam van Wyk'), person('Thandi Nkosi')], newComments: 2 }), 'Sam and Thandi commented on Skeleton Gorge'],
		[news('h', { people: [person('Sam'), person('Thandi'), person('Zola')], newComments: 9 }), 'Sam, Thandi and Zola commented on Skeleton Gorge'],
		[news('h', { newComments: 0, newReactions: 1 }), 'Sam said well done on Skeleton Gorge'],
		[news('h', { newComments: 0, newReactions: 5, people: [person('Sam'), person('Thandi'), person('Zola')] }), 'Sam, Thandi and 3 others said well done on Skeleton Gorge'],
		[news('h', { newComments: 2, newReactions: 1 }), '3 new on Skeleton Gorge']
	])('%#', (n, line) => expect(newsLine(n, 'Skeleton Gorge')).toBe(line));
});
