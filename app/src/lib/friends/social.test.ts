import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, type StoredSession } from '$lib/account/session';
import { NETWORK_MESSAGE, type Person } from './friends';
import { addComment, countCodePoints, deleteComment, editComment, loadComments, loadReactions, setReaction, wellDoneLine } from './social';

const person = (displayName: string): Person => ({ id: displayName, displayName, initials: 'X', mutualFriends: 0, relation: 'FRIEND' });
const sam = person('Sam van Wyk');
const thandi = person('Thandi Nkosi');
const zola = person('Zola Ndlovu');
const pat = person('Pat Jacobs');
const HIKE = { type: 'HIKE' as const, id: 'h1' };

function signedIn(answer: (req: Request) => Response | Promise<Response>) {
	const calls: string[] = [];
	const bodies: unknown[] = [];
	const saved: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Me', initials: 'M', role: 'USER' }
	};
	configureSession({
		storage: { load: () => saved, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
		fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = input instanceof Request ? input : new Request(input, init);
			calls.push(`${req.method} ${new URL(req.url).pathname}`);
			if (req.method === 'POST' || req.method === 'PATCH') bodies.push(await req.clone().json());
			return answer(req);
		}) as typeof fetch
	});
	restoreSession();
	return { calls, bodies };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => configureSession({ baseUrl: null }));
afterEach(() => configureSession({ baseUrl: null }));

describe('wellDoneLine', () => {
	it.each([
		[{ count: 0, mine: false, people: [] }, ''],
		[{ count: 1, mine: false, people: [sam] }, 'Sam said well done'],
		[{ count: 1, mine: true, people: [] }, 'You said well done'],
		[{ count: 2, mine: true, people: [sam] }, 'You and Sam said well done'],
		[{ count: 2, mine: false, people: [sam, thandi] }, 'Sam and Thandi said well done'],
		[{ count: 3, mine: false, people: [sam, thandi, zola] }, 'Sam and 2 others said well done'],
		[{ count: 3, mine: true, people: [sam, thandi] }, 'You and 2 others said well done'],
		[{ count: 4, mine: false, people: [sam, thandi, zola, pat] }, 'Sam, Thandi and 2 others said well done']
	])('%j', (r, line) => expect(wellDoneLine(r)).toBe(line));
});

it('counts characters as the server does: an emoji and its skin tone are two, not four', () => {
	expect(countCodePoints('👍🏽👍🏽')).toBe(4);
	expect('👍🏽👍🏽'.length).toBe(8);
});

describe('the calls', () => {
	it('go where they should', async () => {
		const { calls, bodies } = signedIn((r) => (r.method === 'GET' ? json([]) : r.method === 'POST' || r.method === 'PATCH' ? json({ id: 'c1' }) : new Response(null, { status: 204 })));
		await loadReactions(HIKE);
		await setReaction(HIKE, true);
		await setReaction(HIKE, false);
		await loadComments(HIKE);
		await addComment(HIKE, 'Hello');
		await editComment('c1', 'Hello again');
		await deleteComment('c1');
		expect(calls).toEqual(['GET /api/v1/hikes/h1/reactions', 'PUT /api/v1/hikes/h1/reaction', 'DELETE /api/v1/hikes/h1/reaction',
			'GET /api/v1/hikes/h1/comments', 'POST /api/v1/hikes/h1/comments', 'PATCH /api/v1/comments/c1', 'DELETE /api/v1/comments/c1']);
		expect(bodies).toEqual([{ body: 'Hello' }, { body: 'Hello again' }]);
	});

	it("carry the server's own sentence, or the usual one for no signal", async () => {
		signedIn(() => json({ detail: 'Only friends can do that.' }, 403));
		await expect(setReaction(HIKE, true)).rejects.toMatchObject({ message: 'Only friends can do that.', status: 403 });
		signedIn(() => { throw new TypeError('offline'); });
		await expect(loadComments(HIKE)).rejects.toMatchObject({ message: NETWORK_MESSAGE, status: undefined });
	});
});
