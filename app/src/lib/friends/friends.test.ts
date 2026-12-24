import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, signOut, type StoredSession, type TokenStorage } from '$lib/account/session';
import {
	overview, incomingCount, friendsOffline, refreshFriends, searchPeople, sendRequest, acceptRequest, declineRequest, cancelRequest, removeFriend, blockPerson, unblockPerson, loadBlocked, reportContent,
	FriendsError, type Overview, type Person
} from './friends';

const BASE = 'http://srv';
const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
const stored = (u = user): StoredSession => ({ accessToken: 'a1', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r1', user: u });
const storage = (initial: StoredSession | null): TokenStorage => {
	let v = initial;
	return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
};
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const sam: Person = { id: 'p1', displayName: 'Sam', initials: 'S', mutualFriends: 2, relation: 'FRIEND' };
const zola: Person = { id: 'p2', displayName: 'Zola', initials: 'Z', mutualFriends: 0, relation: 'REQUEST_RECEIVED' };
const empty: Overview = { friends: [], incoming: [], outgoing: [] };
const withRequest: Overview = { friends: [], incoming: [{ id: 'r1', person: zola, sentAt: '2026-12-21T10:00:00Z' }], outgoing: [] };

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
	return { calls, line: () => calls.map((c) => `${c.method} ${new URL(c.url).pathname}`) };
}

beforeEach(() => configureSession({ storage: storage(null), baseUrl: BASE }));

describe('friends', () => {
	it('refreshKeepsLastOverviewWhenOffline', async () => {
		let online = true;
		signedIn(() => { if (!online) throw new TypeError('offline'); return json(withRequest); });
		await refreshFriends();
		expect(get(overview)).toEqual(withRequest);
		expect(get(friendsOffline)).toBe(false);
		online = false;
		await expect(refreshFriends()).resolves.toBeUndefined();
		expect(get(overview)).toEqual(withRequest);
		expect(get(friendsOffline)).toBe(true);
		online = true;
		await refreshFriends();
		expect(get(friendsOffline)).toBe(false);
	});

	it('a server that answers with an error counts as out of reach, and keeps what was known', async () => {
		let status = 200;
		signedIn(() => status === 200 ? json(withRequest) : json({ detail: 'x' }, status));
		await refreshFriends();
		for (const s of [503, 404]) {
			status = s;
			await refreshFriends();
			expect(get(friendsOffline)).toBe(true);
			expect(get(overview)).toEqual(withRequest);
		}
	});

	it('only the latest refresh is kept, whatever order the answers come in', async () => {
		const answers: ((r: Response) => void)[] = [];
		signedIn(() => new Promise<Response>((resolve) => answers.push(resolve)));
		const first = refreshFriends();
		const second = refreshFriends();
		await new Promise((r) => setTimeout(r, 0));
		expect(answers).toHaveLength(2);
		answers[1](json(withRequest));
		await second;
		answers[0](json(empty));
		await first;
		expect(get(overview)).toEqual(withRequest);
	});

	it('writeRefreshesOverview', async () => {
		let answer: Overview = withRequest;
		const { line } = signedIn((req) => new URL(req.url).pathname === '/api/v1/friends' ? json(answer) : new Response(null, { status: 204 }));
		await refreshFriends();
		answer = { friends: [{ ...zola, relation: 'FRIEND' }], incoming: [], outgoing: [] };
		await acceptRequest('r1');
		expect(line()).toEqual(['GET /api/v1/friends', 'POST /api/v1/friends/requests/r1/accept', 'GET /api/v1/friends']);
		expect(get(overview)?.friends.map((p) => p.id)).toEqual(['p2']);
		expect(get(overview)?.incoming).toEqual([]);
	});

	it('every write goes to its own path and refreshes', async () => {
		const { line } = signedIn((req) => {
			const p = new URL(req.url).pathname;
			if (p === '/api/v1/friends') return json(empty);
			if (p === '/api/v1/friends/requests') return json({ ...sam, relation: 'REQUEST_SENT' });
			return new Response(null, { status: 204 });
		});
		expect((await sendRequest('p1')).relation).toBe('REQUEST_SENT');
		await declineRequest('r2');
		await cancelRequest('r3');
		await removeFriend('p4');
		expect(line().filter((l) => !l.endsWith('/api/v1/friends'))).toEqual([
			'POST /api/v1/friends/requests', 'POST /api/v1/friends/requests/r2/decline', 'DELETE /api/v1/friends/requests/r3', 'DELETE /api/v1/friends/p4'
		]);
		expect(line().filter((l) => l === 'GET /api/v1/friends')).toHaveLength(4);
	});

	it('searches by name', async () => {
		const { calls } = signedIn(() => json([sam]));
		expect(await searchPeople('sam')).toEqual([sam]);
		expect(new URL(calls[0].url).searchParams.get('q')).toBe('sam');
	});

	it('serverDetailBecomesTheMessage', async () => {
		signedIn(() => json({ detail: 'You have 20 requests waiting. Cancel one, or wait for an answer.' }, 409));
		const e = await sendRequest('p1').catch((x) => x);
		expect(e).toBeInstanceOf(FriendsError);
		expect(e.message).toBe('You have 20 requests waiting. Cancel one, or wait for an answer.');
		signedIn(() => json({ detail: 'Too many searches. Try again in a minute.' }, 429));
		await expect(searchPeople('sam')).rejects.toThrow('Too many searches. Try again in a minute.');
	});

	it('no signal gives the sentence for it, and a body-less failure a plain one', async () => {
		signedIn(() => { throw new TypeError('offline'); });
		await expect(removeFriend('p1')).rejects.toThrow("Can't reach Spoorsny right now. Check your signal and try again.");
		signedIn(() => new Response(null, { status: 500 }));
		await expect(removeFriend('p1')).rejects.toThrow('Something went wrong. Try again.');
	});

	it('signOutClearsOverview', async () => {
		signedIn(() => json(withRequest));
		await refreshFriends();
		expect(get(overview)).not.toBeNull();
		await signOut();
		expect(get(overview)).toBeNull();
		expect(get(incomingCount)).toBe(0);
	});

	it('a different user signing in does not see the last one', async () => {
		signedIn(() => json(withRequest));
		await refreshFriends();
		configureSession({ storage: storage(stored({ ...user, id: 'u2' })), fetch: (async () => { throw new TypeError('offline'); }) as typeof fetch, baseUrl: BASE });
		restoreSession();
		expect(get(overview)).toBeNull();
	});

	it('signed out, nothing is asked', async () => {
		const { calls } = signedIn(() => json(empty));
		await signOut();
		const before = calls.length;
		await refreshFriends();
		expect(calls).toHaveLength(before);
		await expect(sendRequest('p1')).rejects.toThrow("You're not signed in.");
	});

	it('incomingCountFollowsOverview', async () => {
		let answer: Overview = empty;
		signedIn(() => json(answer));
		expect(get(incomingCount)).toBe(0);
		answer = withRequest;
		await refreshFriends();
		expect(get(incomingCount)).toBe(1);
		answer = empty;
		await refreshFriends();
		expect(get(incomingCount)).toBe(0);
	});
});

describe('blocks and reports', () => {
	it('blockPerson PUTs the block and brings the overview up to date', async () => {
		let answer: Overview = { friends: [sam], incoming: [], outgoing: [] };
		const { line } = signedIn((req) => {
			const p = new URL(req.url).pathname;
			if (p === '/api/v1/blocks/p1') { answer = empty; return new Response(null, { status: 204 }); }
			return json(answer);
		});
		await refreshFriends();
		await blockPerson('p1');
		expect(line()).toContain('PUT /api/v1/blocks/p1');
		expect(get(overview)).toEqual(empty);
	});

	it('unblockPerson DELETEs the block', async () => {
		const { line } = signedIn(() => new Response(null, { status: 204 }));
		await unblockPerson('p1');
		expect(line()).toEqual(['DELETE /api/v1/blocks/p1']);
	});

	it('loadBlocked lists who is blocked', async () => {
		signedIn(() => json([{ id: 'p1', displayName: 'Sam', initials: 'S' }]));
		expect(await loadBlocked()).toEqual([{ id: 'p1', displayName: 'Sam', initials: 'S' }]);
	});

	it('reportContent sends the target, reason and note', async () => {
		const { calls } = signedIn(() => new Response(null, { status: 204 }));
		await reportContent({ type: 'HIKE', id: 'h1', label: "Sam's review" }, 'SPAM', 'buy now');
		expect(new URL(calls[0].url).pathname).toBe('/api/v1/content-reports');
		expect(await calls[0].json()).toEqual({ targetType: 'HIKE', targetId: 'h1', reason: 'SPAM', note: 'buy now' });
	});

	it('reportContent leaves out an empty note', async () => {
		const { calls } = signedIn(() => new Response(null, { status: 204 }));
		await reportContent({ type: 'USER', id: 'p1', label: 'Sam' }, 'ABUSE', '  ');
		expect(await calls[0].json()).toEqual({ targetType: 'USER', targetId: 'p1', reason: 'ABUSE' });
	});

	it('a refusal comes back as the server sentence, and no signal as the no-signal sentence', async () => {
		signedIn(() => json({ detail: "You've sent a lot of reports today. Try again tomorrow." }, 429));
		await expect(reportContent({ type: 'USER', id: 'p1', label: 'Sam' }, 'SPAM', '')).rejects.toThrow("You've sent a lot of reports today. Try again tomorrow.");
		signedIn(() => { throw new TypeError('offline'); });
		await expect(blockPerson('p1')).rejects.toThrow("Can't reach Spoorsny right now. Check your signal and try again.");
	});

	it('a photo can be reported', async () => {
		const { calls } = signedIn(() => new Response(null, { status: 204 }));
		await reportContent({ type: 'PHOTO', id: 'ph1', label: 'this photo' }, 'PHOTO', ' ');
		expect(await calls[0].json()).toEqual({ targetType: 'PHOTO', targetId: 'ph1', reason: 'PHOTO' });
	});
});
