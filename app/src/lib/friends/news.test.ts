import { afterEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, signOut, type StoredSession } from '$lib/account/session';
import {
	acceptedCount, acceptedEarlier, answersLine, hikeNews, markAcceptedSeen, markSeen, newAnswers, newlyAccepted, newsCount, newsLine, refreshNews, saidOnHikes, seenAnswers, seenNews,
	type AcceptedRequest, type HikeAnswers, type HikeNews
} from './news';

const person = (displayName: string) => ({ id: displayName, displayName, initials: 'X', mutualFriends: 0, relation: 'FRIEND' as const });
const news = (hikeId: string, over: Partial<HikeNews> = {}): HikeNews =>
	({ hikeId, title: 'Tokai loop', routeId: null, newReactions: 0, newComments: 1, people: [person('Sam van Wyk')], shared: true, reactionCount: 0, commentCount: 1, ...over });

const later = (hikeId: string, over: Partial<HikeAnswers> = {}): HikeAnswers =>
	({ hikeId, title: 'Lion’s Head', routeId: null, owner: person('Anna Botha'), commentCount: 2, newPeople: 1, people: [person('Anna Botha')], ...over });

let answer: () => Response | Promise<Response>;
let fromFriends: () => Response;
let calls: string[] = [];
function signIn() {
	calls = [];
	fromFriends = () => json({ answers: [], accepted: [] });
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
			return path === '/api/v1/activity/hikes' ? answer() : path === '/api/v1/activity/friends' ? fromFriends() : new Response(null, { status: 204 });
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

describe('news from friends', () => {
	const accepted = (name: string, seen = false): AcceptedRequest => ({ person: person(name), seen });

	it("counts a friend's hike someone commented on after the reader with the reader's own, and keeps it once looked at", async () => {
		signIn();
		answer = () => json([news('h1')]);
		fromFriends = () => json({ answers: [later('f1'), later('f2', { newPeople: 0 })], accepted: [] });
		await refreshNews();
		expect(get(newsCount)).toBe(2);
		expect(get(newAnswers).map((n) => n.hikeId)).toEqual(['f1']);
		expect(get(seenAnswers).map((n) => n.hikeId)).toEqual(['f2']);
		await markSeen('f1');
		expect(calls).toContain('POST /api/v1/hikes/f1/activity/seen');
		expect(get(newsCount)).toBe(1);
		expect(get(seenAnswers).map((n) => n.hikeId)).toEqual(['f1', 'f2']);
	});

	it('an accepted request is new until looked at, and told to the server once', async () => {
		signIn();
		answer = () => json([]);
		fromFriends = () => json({ answers: [], accepted: [accepted('Sam'), accepted('Zola', true)] });
		await refreshNews();
		expect(get(acceptedCount)).toBe(1);
		expect(get(newlyAccepted).map((a) => a.person.id)).toEqual(['Sam']);
		await markAcceptedSeen('Sam');
		await markAcceptedSeen('Zola');
		await markAcceptedSeen('Nobody');
		expect(get(acceptedCount)).toBe(0);
		expect(get(acceptedEarlier).map((a) => a.person.id)).toEqual(['Sam', 'Zola']);
		expect(calls.filter((c) => c.startsWith('POST'))).toEqual(['POST /api/v1/activity/accepted/Sam/seen']);
	});

	it('a server from before this has none of it, and news on your own hikes still comes', async () => {
		signIn();
		answer = () => json([news('h1')]);
		fromFriends = () => json({ detail: 'Not found' }, 404);
		await refreshNews();
		expect(get(newsCount)).toBe(1);
		expect(get(newAnswers)).toEqual([]);
		expect(get(acceptedCount)).toBe(0);
	});

	it('is cleared on sign-out', async () => {
		signIn();
		answer = () => json([]);
		fromFriends = () => json({ answers: [later('f1')], accepted: [accepted('Sam')] });
		await refreshNews();
		await signOut();
		expect(get(newAnswers)).toEqual([]);
		expect(get(newlyAccepted)).toEqual([]);
	});

	it.each([
		[later('h'), 'Anna commented after you on Skeleton Gorge'],
		[later('h', { newPeople: 2, people: [person('Sam'), person('Anna')] }), 'Sam and Anna commented after you on Skeleton Gorge'],
		[later('h', { newPeople: 3, people: [person('Sam'), person('Anna'), person('Zola')] }), 'Sam and 2 others commented after you on Skeleton Gorge']
	])('answersLine %#', (n, line) => expect(answersLine(n, 'Skeleton Gorge')).toBe(line));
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
