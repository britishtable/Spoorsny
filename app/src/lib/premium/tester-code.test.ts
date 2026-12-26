import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, type StoredSession, type TokenStorage } from '$lib/account/session';
import { FriendsError } from '$lib/friends/friends';
import { premiumAnswer, startPremium } from './entitlement';
import {
	clearTesterWelcome, holdTesterCode, readTesterCode, testerUrl, testerWelcome, useHeldTesterCode, useTesterCode
} from './tester-code';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const CODE = 'ABCDEFGHJK';
const answer = {
	premium: true, until: '2027-02-28T21:59:59Z', state: null, plan: null, source: null, willRenew: false, trial: false,
	graceEndsAt: null, canBuy: true, foundingTester: true, trialAvailable: true, playAvailable: false, testerPrice: false, periodEnd: null, freeRegionGroup: null,
	freeRegionChangeFrom: null, limits: { photosPerHike: 100, photoBytes: 5_000_000_000 }, asOf: '2026-12-24T10:00:00Z'
};

let sent: string[];
let asked: number;
let useAnswer: () => Response;
let stop: () => void;

function signIn() {
	const saved: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const }
	};
	const storage: TokenStorage = { load: () => saved, save: () => {}, clear: () => {} };
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const p = new URL(req.url).pathname;
		if (p === '/api/v1/me/premium/tester-code' && req.method === 'POST') { sent.push((await req.json()).code); return useAnswer(); }
		if (p === '/api/v1/me/premium') { asked++; return json(answer); }
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

beforeEach(() => {
	localStorage.clear();
	clearTesterWelcome();
	sent = [];
	asked = 0;
	useAnswer = () => json(answer);
	signIn();
	stop = startPremium();
});
afterEach(() => { stop(); vi.useRealTimers(); configureSession({ baseUrl: null }); });

describe('tester links', () => {
	it('testerUrl and readTesterCode round-trip, always on the public origin', () => {
		const url = testerUrl(CODE);
		expect(url).toBe(`https://spoorsny.app/t#c=${CODE}`);
		expect(readTesterCode(new URL(url).hash)).toBe(CODE);
	});

	it('reads a code typed with spaces, hyphens or small letters', () => {
		expect(readTesterCode('#c=abcde-fghjk')).toBe('abcde-fghjk');
		expect(readTesterCode('#c=ABCDE%20FGHJK')).toBe('ABCDE FGHJK');
	});

	it.each(['', '#c=', '#c=<script>', '#c=ABC', `#c=${'A'.repeat(60)}`, '#t=' + CODE, '#c=ABCDEF%0AGH'])('reads no code from %s', (hash) => {
		expect(readTesterCode(hash)).toBeNull();
	});
});

describe('using a code', () => {
	it('sends the code, answers with the premium it gave, and refreshes the kept answer', async () => {
		const before = asked;
		const got = await useTesterCode(CODE);
		expect(sent).toEqual([CODE]);
		expect(got.foundingTester).toBe(true);
		expect(asked).toBe(before + 1);
		expect(get(premiumAnswer)?.premium).toBe(true);
	});

	it("throws the server's sentence when the code is no good", async () => {
		useAnswer = () => json({ detail: "That code isn't valid any more." }, 404);
		const err = await useTesterCode(CODE).catch((e) => e);
		expect(err).toBeInstanceOf(FriendsError);
		expect(err.message).toBe("That code isn't valid any more.");
		expect(err.status).toBe(404);
	});
});

describe('a code held through sign-in', () => {
	it('is used once, shown as a welcome, and cleared', async () => {
		holdTesterCode(CODE);
		expect(JSON.parse(localStorage.getItem('spoorsny.testerCode')!).code).toBe(CODE);

		expect((await useHeldTesterCode())?.premium).toBe(true);
		expect(sent).toEqual([CODE]);
		expect(get(testerWelcome)?.foundingTester).toBe(true);
		expect(localStorage.getItem('spoorsny.testerCode')).toBeNull();

		expect(await useHeldTesterCode()).toBeNull();
		expect(sent).toEqual([CODE]);
	});

	it('with none held, does nothing', async () => {
		expect(await useHeldTesterCode()).toBeNull();
		expect(sent).toEqual([]);
		expect(get(testerWelcome)).toBeNull();
	});

	it('aHeldCodeOlderThanAnHourIsDropped', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-12-24T08:00:00Z'));
		holdTesterCode(CODE);
		vi.setSystemTime(new Date('2026-12-24T09:00:01Z'));

		expect(await useHeldTesterCode()).toBeNull();
		expect(sent).toEqual([]);
		expect(localStorage.getItem('spoorsny.testerCode')).toBeNull();
	});

	it('aHeldCodeIsClearedWhetherOrNotItWorked', async () => {
		useAnswer = () => json({ detail: "That code isn't valid any more." }, 404);
		holdTesterCode(CODE);

		expect(await useHeldTesterCode()).toBeNull();
		expect(sent).toEqual([CODE]);
		expect(localStorage.getItem('spoorsny.testerCode')).toBeNull();
		expect(get(testerWelcome)).toBeNull();
	});

	it('a held thing that is not a code is dropped unsent', async () => {
		for (const bad of ['{', '"ABCDEFGHJK"', JSON.stringify({ code: '<script>', at: Date.now() }), JSON.stringify({ code: CODE })]) {
			localStorage.setItem('spoorsny.testerCode', bad);
			expect(await useHeldTesterCode()).toBeNull();
			expect(localStorage.getItem('spoorsny.testerCode')).toBeNull();
		}
		expect(sent).toEqual([]);
	});

	it('two callers at once make one call', async () => {
		holdTesterCode(CODE);
		const [a, b] = await Promise.all([useHeldTesterCode(), useHeldTesterCode()]);
		expect(a?.premium).toBe(true);
		expect(b?.premium).toBe(true);
		expect(sent).toEqual([CODE]);
	});
});
