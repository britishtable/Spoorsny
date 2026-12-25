import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureSession, restoreSession, type StoredSession } from '$lib/account/session';
import { FriendsError } from '$lib/friends/friends';
import { closeTesterCode, findAccount, grantPremium, makeTesterCode, revokeGrant, testerCodes } from './admin';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let calls: { line: string; body: unknown }[];
let answer: (line: string) => Response;

beforeEach(() => {
	calls = [];
	answer = () => json({});
	const s: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Admin', initials: 'A', role: 'ADMIN' }
	};
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const url = new URL(req.url);
		const line = `${req.method} ${url.pathname}${url.search}`;
		const text = await req.text();
		calls.push({ line, body: text ? JSON.parse(text) : null });
		return answer(line);
	}) as typeof fetch;
	configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
});
afterEach(() => configureSession({ baseUrl: null }));

describe('premium admin calls', () => {
	it('findAccount sends the email in the body, never in the address', async () => {
		answer = () => json({ id: 'p1', displayName: 'Sam' });
		expect((await findAccount('sam+hike@example.com')).displayName).toBe('Sam');
		expect(calls).toEqual([{ line: 'POST /api/v1/admin/premium/accounts/look-up', body: { email: 'sam+hike@example.com' } }]);
	});

	it('findAccount passes on a 404 with the server\'s sentence', async () => {
		answer = () => json({ detail: "There's no account with that address." }, 404);
		const err = await findAccount('nobody@example.com').catch((e) => e);
		expect(err).toBeInstanceOf(FriendsError);
		expect(err.status).toBe(404);
		expect(err.message).toBe("There's no account with that address.");
	});

	it('grantPremium posts the account, reason, end and note', async () => {
		answer = () => json({ id: 'g1', reason: 'SUPPORT' }, 201);
		expect((await grantPremium('p1', 'SUPPORT', '2027-03-01T21:59:59.000Z', 'Lost a week')).id).toBe('g1');
		expect(calls).toEqual([{
			line: 'POST /api/v1/admin/premium/grants',
			body: { userId: 'p1', reason: 'SUPPORT', endsAt: '2027-03-01T21:59:59.000Z', note: 'Lost a week' }
		}]);
	});

	it('grantPremium with no end sends none', async () => {
		answer = () => json({ id: 'g1' }, 201);
		await grantPremium('p1', 'OWNER', null, '');
		expect(calls[0].body).toEqual({ userId: 'p1', reason: 'OWNER', endsAt: null, note: '' });
	});

	it('revokeGrant deletes the grant', async () => {
		answer = () => new Response(null, { status: 204 });
		await revokeGrant('g1');
		expect(calls).toEqual([{ line: 'DELETE /api/v1/admin/premium/grants/g1', body: null }]);
	});

	it('testerCodes reads the list', async () => {
		answer = () => json([{ code: 'ABCDEFGHJK' }]);
		expect((await testerCodes())[0].code).toBe('ABCDEFGHJK');
		expect(calls).toEqual([{ line: 'GET /api/v1/admin/premium/tester-codes', body: null }]);
	});

	it('makeTesterCode posts the label, the cap and both dates', async () => {
		answer = () => json({ code: 'ABCDEFGHJK' }, 201);
		await makeTesterCode('Mountain Club', 25, '2027-01-24T21:59:59.000Z', '2027-02-28T21:59:59.000Z');
		expect(calls).toEqual([{
			line: 'POST /api/v1/admin/premium/tester-codes',
			body: { label: 'Mountain Club', maxUses: 25, expiresAt: '2027-01-24T21:59:59.000Z', grantEndsAt: '2027-02-28T21:59:59.000Z' }
		}]);
	});

	it('closeTesterCode deletes the code', async () => {
		answer = () => new Response(null, { status: 204 });
		await closeTesterCode('ABCDEFGHJK');
		expect(calls).toEqual([{ line: 'DELETE /api/v1/admin/premium/tester-codes/ABCDEFGHJK', body: null }]);
	});

	it('a non-admin is refused with a 403', async () => {
		answer = () => json({ detail: 'Not allowed' }, 403);
		const err = await testerCodes().catch((e) => e);
		expect(err.status).toBe(403);
	});
});
