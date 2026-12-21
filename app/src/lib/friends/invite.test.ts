import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, type StoredSession, type TokenStorage } from '$lib/account/session';
import { currentInvite, holdInvite, inviteUrl, readInviteToken, redeemHeldInvite, redeemInvite, resetInvite } from './invite';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TOKEN = 'A'.repeat(43);
const HOUR = 3_600_000;

let calls: string[];
let minted: number;
let redeemAnswer: () => Response;
let failPost: boolean;

function signInAs(id: string) {
	const saved: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id, displayName: 'Thandi', initials: 'T', role: 'USER' as const }
	};
	const storage: TokenStorage = { load: () => saved, save: () => {}, clear: () => {} };
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const p = new URL(req.url).pathname;
		calls.push(`${req.method} ${p}`);
		if (p === '/api/v1/friends/invites' && req.method === 'POST') {
			if (failPost) throw new TypeError('offline');
			minted++;
			return json({ token: `tok${minted}`.padEnd(43, 'x'), expiresAt: new Date(Date.now() + 7 * 24 * HOUR).toISOString() });
		}
		if (p === '/api/v1/friends/invites' && req.method === 'DELETE') return new Response(null, { status: 204 });
		if (p === '/api/v1/friends/invites/redeem') return redeemAnswer();
		if (p === '/api/v1/friends') return json({ friends: [], incoming: [], outgoing: [] });
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

beforeEach(() => {
	localStorage.clear();
	calls = [];
	minted = 0;
	failPost = false;
	redeemAnswer = () => json({ id: 'p1', displayName: 'Sam', initials: 'S', mutualFriends: 0, relation: 'FRIEND' });
	signInAs('u1');
});
afterEach(() => { vi.useRealTimers(); configureSession({ baseUrl: null }); });

describe('invite links', () => {
	it('inviteUrl and readInviteToken round-trip, always on the public origin', () => {
		const url = inviteUrl(TOKEN);
		expect(url).toBe(`https://spoorsny.app/f#t=${TOKEN}`);
		expect(readInviteToken(new URL(url).hash)).toBe(TOKEN);
	});

	it.each(['', '#t=', '#t=<script>', '#t=short', `#t=${'a'.repeat(500)}`, '#x=' + TOKEN])('reads no token from %s', (hash) => {
		expect(readInviteToken(hash)).toBeNull();
	});

	it('currentInviteReusesAKeptOne', async () => {
		const a = await currentInvite();
		const b = await currentInvite();
		expect(b).toEqual(a);
		expect(calls.filter((c) => c === 'POST /api/v1/friends/invites')).toHaveLength(1);
	});

	it('currentInviteMakesANewOneInsideTheLastDay', async () => {
		const a = await currentInvite();
		localStorage.setItem('spoorsny.myInvite:u1', JSON.stringify({ token: a.token, expiresAt: new Date(Date.now() + 23 * HOUR).toISOString() }));
		const b = await currentInvite();
		expect(b.token).not.toBe(a.token);
		expect(minted).toBe(2);
	});

	it('keptInviteIsPerAccount', async () => {
		const a = await currentInvite();
		signInAs('u2');
		const b = await currentInvite();
		expect(b.token).not.toBe(a.token);
		signInAs('u1');
		expect((await currentInvite()).token).toBe(a.token);
	});

	it('resetInvite deletes the old links, then makes a new one', async () => {
		const a = await currentInvite();
		calls = [];
		const b = await resetInvite();
		expect(calls).toEqual(['DELETE /api/v1/friends/invites', 'POST /api/v1/friends/invites']);
		expect(b.token).not.toBe(a.token);
		expect((await currentInvite()).token).toBe(b.token);
	});

	it('redeemInvite returns the person and refreshes the friends', async () => {
		const p = await redeemInvite(TOKEN);
		expect(p.displayName).toBe('Sam');
		expect(calls).toContain('GET /api/v1/friends');
	});

	it('heldInviteOlderThanAnHourIsDropped', async () => {
		localStorage.setItem('spoorsny.invite', JSON.stringify({ token: TOKEN, at: Date.now() - 2 * HOUR }));
		expect(await redeemHeldInvite()).toBeNull();
		expect(calls).toEqual([]);
		expect(localStorage.getItem('spoorsny.invite')).toBeNull();
	});

	it('a fresh held invite is redeemed and cleared', async () => {
		holdInvite(TOKEN);
		expect((await redeemHeldInvite())?.displayName).toBe('Sam');
		expect(localStorage.getItem('spoorsny.invite')).toBeNull();
	});

	it('heldInviteIsClearedEvenWhenRedeemFails', async () => {
		redeemAnswer = () => json({ detail: 'This invite link no longer works. Ask your friend for a new one.' }, 404);
		holdInvite(TOKEN);
		expect(await redeemHeldInvite()).toBeNull();
		expect(localStorage.getItem('spoorsny.invite')).toBeNull();
		expect(await redeemHeldInvite()).toBeNull();
		expect(calls.filter((c) => c.endsWith('/redeem'))).toHaveLength(1);
	});

	it('heldInviteIsRedeemedOnce', async () => {
		holdInvite(TOKEN);
		const [a, b] = await Promise.all([redeemHeldInvite(), redeemHeldInvite()]);
		expect(a?.displayName).toBe('Sam');
		expect(b).toBe(a);
		await redeemHeldInvite();
		expect(calls.filter((c) => c.endsWith('/redeem'))).toHaveLength(1);
	});

	it('resetRemovesTheKeptInviteOnceTheServerHasDroppedIt', async () => {
		await currentInvite();
		failPost = true;
		await expect(resetInvite()).rejects.toThrow();
		expect(localStorage.getItem('spoorsny.myInvite:u1')).toBeNull();
		failPost = false;
		const fresh = await currentInvite();
		expect(fresh.token).toBe('tok2'.padEnd(43, 'x'));
	});

	it('heldInviteIsNotRedeemedForAnAccountThatSignsInADayLater', async () => {
		vi.useFakeTimers();
		holdInvite(TOKEN);
		vi.advanceTimersByTime(24 * HOUR);
		expect(await redeemHeldInvite()).toBeNull();
		expect(calls).toEqual([]);
		expect(localStorage.getItem('spoorsny.invite')).toBeNull();
	});

	it('survives storage that throws, keeping the invite in memory', async () => {
		const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('private'); });
		const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('private'); });
		const a = await currentInvite();
		expect((await currentInvite()).token).toBe(a.token);
		set.mockRestore(); get.mockRestore();
	});
});
