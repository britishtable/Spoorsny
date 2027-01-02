import { get } from 'svelte/store';
import { photoLimit } from '$lib/photos/store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureSession, restoreSession, signOut, type StoredSession, type TokenStorage } from '$lib/account/session';
import {
	isPremium, premiumAnswer, premiumNow, refreshPremium, RENEWING_ALLOWANCE_MS, showSupporterBadge, startPremium, type Kept, type PremiumAnswer
} from './entitlement';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-03-01T08:00:00Z');
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const free = (over: Partial<PremiumAnswer> = {}): PremiumAnswer => ({
	premium: false, until: null, state: null, plan: null, source: null, willRenew: false, trial: false, graceEndsAt: null,
	canBuy: true, foundingTester: false, trialAvailable: true, playAvailable: false, testerPrice: false, periodEnd: null, freeRegionGroup: null, freeRegionChangeFrom: null,
	limits: { photosPerHike: 20, photoBytes: 500_000_000 }, asOf: new Date(NOW).toISOString(), ...over
});
const paid = (until: number, over: Partial<PremiumAnswer> = {}): PremiumAnswer =>
	free({
		premium: true, until: new Date(until).toISOString(), state: 'ACTIVE', plan: 'YEARLY', source: 'PLAY', willRenew: true,
		canBuy: false, limits: { photosPerHike: 100, photoBytes: 5_000_000_000 }, ...over
	});
const kept = (answer: PremiumAnswer, heardAt = NOW): Kept => ({ answer, heardAt });

describe('premiumNow', () => {
	it('is false when nothing was ever heard', () => {
		expect(premiumNow(null, NOW)).toBe(false);
	});

	it('is false for a free answer', () => {
		expect(premiumNow(kept(free()), NOW)).toBe(false);
	});

	it('is true for a grant with no end, however long ago it was heard', () => {
		const open = kept(free({ premium: true, until: null }));
		expect(premiumNow(open, NOW)).toBe(true);
		expect(premiumNow(open, NOW + 400 * DAY)).toBe(true);
	});

	it('renewing: lasts 30 days past its date, and no longer', () => {
		const until = NOW + 10 * DAY;
		const k = kept(paid(until));
		expect(premiumNow(k, until + 29 * DAY)).toBe(true);
		expect(premiumNow(k, until + RENEWING_ALLOWANCE_MS)).toBe(true);
		expect(premiumNow(k, until + 31 * DAY)).toBe(false);
	});

	it('not renewing: lasts to its date and not a minute more', () => {
		const until = NOW + 10 * DAY;
		const k = kept(paid(until, { state: 'CANCELLED', willRenew: false }));
		expect(premiumNow(k, until)).toBe(true);
		expect(premiumNow(k, until + 60_000)).toBe(false);
	});

	it('a trial that will renew follows the renewing rule', () => {
		const until = NOW + 7 * DAY;
		const k = kept(paid(until, { state: 'TRIAL', trial: true }));
		expect(premiumNow(k, until + 29 * DAY)).toBe(true);
		expect(premiumNow(k, until + 31 * DAY)).toBe(false);
	});

	it('a grant with a date ends on it', () => {
		const until = NOW + 5 * DAY;
		const k = kept(free({ premium: true, until: new Date(until).toISOString() }));
		expect(premiumNow(k, until)).toBe(true);
		expect(premiumNow(k, until + 1000)).toBe(false);
	});

	it("counts time from the server's clock, not a phone set to the wrong day", () => {
		const until = NOW + 10 * DAY;
		// The phone thinks it is a year later than the server said it was when it answered.
		const wrong = NOW + 365 * DAY;
		const k = kept(paid(until, { willRenew: false, state: 'CANCELLED' }), wrong);
		expect(premiumNow(k, wrong + 9 * DAY)).toBe(true);
		expect(premiumNow(k, wrong + 11 * DAY)).toBe(false);
	});

	it('is false for an answer whose date cannot be read', () => {
		expect(premiumNow(kept(paid(NOW, { until: 'soon' })), NOW)).toBe(false);
	});
});

describe('the kept answer', () => {
	let answer: () => Response | Promise<Response>;
	let badge: (show: boolean) => Response;
	let asked: number;
	let now: number;
	let stop: (() => void) | null;
	let saved: StoredSession | null;

	const storage: TokenStorage = { load: () => saved, save: (s) => { saved = s; }, clear: () => { saved = null; } };
	const user = (id: string): StoredSession => ({
		accessToken: `a-${id}`, accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id, displayName: 'Thandi', initials: 'T', role: 'USER' as const }
	});
	const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

	function signInAs(id: string) {
		saved = user(id);
		restoreSession();
	}
	function start() {
		stop = startPremium({ storage: localStorage, now: () => now });
	}

	beforeEach(() => {
		localStorage.clear();
		asked = 0;
		now = NOW;
		stop = null;
		saved = null;
		answer = () => json(paid(NOW + 10 * DAY));
		const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = input instanceof Request ? input : new Request(input, init);
			const p = new URL(req.url).pathname;
			if (p === '/api/v1/me/premium') { asked++; return answer(); }
			if (p === '/api/v1/me/premium/supporter-badge') return badge((await req.json()).show);
			if (p === '/api/v1/auth/logout') return new Response(null, { status: 204 });
			return new Response(null, { status: 404 });
		}) as typeof fetch;
		configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	});
	afterEach(() => { stop?.(); configureSession({ baseUrl: null }); });

	it('aFreshAnswerReplacesTheKeptOne', async () => {
		signInAs('u1');
		start();
		await flush();
		expect(get(isPremium)).toBe(true);
		expect(get(premiumAnswer)?.plan).toBe('YEARLY');

		// Premium to free at once: a refund, say. Only a fresh answer can do this, and it does.
		answer = () => json(free());
		expect(await refreshPremium()).toBe(true);
		expect(get(isPremium)).toBe(false);
		expect(get(premiumAnswer)?.premium).toBe(false);

		answer = () => json(paid(NOW + 20 * DAY));
		expect(await refreshPremium()).toBe(true);
		expect(get(isPremium)).toBe(true);
	});

	it('aFailedAskKeepsTheOldAnswer', async () => {
		signInAs('u1');
		start();
		await flush();
		const before = get(premiumAnswer);
		expect(before?.premium).toBe(true);

		answer = () => { throw new TypeError('offline'); };
		expect(await refreshPremium()).toBe(false);
		expect(get(premiumAnswer)).toEqual(before);

		answer = () => json({ detail: 'Internal server error' }, 500);
		expect(await refreshPremium()).toBe(false);
		expect(get(premiumAnswer)).toEqual(before);

		answer = () => json({ detail: 'Authentication required' }, 401);
		expect(await refreshPremium()).toBe(false);
		expect(get(premiumAnswer)).toEqual(before);
		expect(get(isPremium)).toBe(true);
		expect(JSON.parse(localStorage.getItem('spoorsny.premium:u1')!).answer.premium).toBe(true);
	});

	it('theAnswerSurvivesARestart', async () => {
		signInAs('u1');
		start();
		await flush();
		expect(get(isPremium)).toBe(true);
		stop!();

		// The app starts again on a mountain: the same sign-in, no signal.
		configureSession({ storage, fetch: (async () => { throw new TypeError('offline'); }) as typeof fetch, baseUrl: 'http://srv' });
		expect(get(isPremium)).toBe(false);
		restoreSession();
		start();
		await flush();
		expect(get(isPremium)).toBe(true);
		expect(get(premiumAnswer)?.source).toBe('PLAY');
	});

	it('a kept answer runs out by the rules when no fresh one comes', async () => {
		answer = () => json(paid(NOW + 10 * DAY, { state: 'CANCELLED', willRenew: false }));
		signInAs('u1');
		start();
		await flush();
		stop!();

		answer = () => { throw new TypeError('offline'); };
		now = NOW + 11 * DAY;
		start();
		await flush();
		expect(get(premiumAnswer)?.premium).toBe(true);
		expect(get(isPremium)).toBe(false);
	});

	it('twoAccountsNeverShareAnAnswer', async () => {
		signInAs('a');
		start();
		await flush();
		expect(get(isPremium)).toBe(true);

		await signOut();
		expect(get(isPremium)).toBe(false);
		expect(get(premiumAnswer)).toBeNull();

		answer = () => { throw new TypeError('offline'); };
		signInAs('b');
		await flush();
		expect(get(isPremium)).toBe(false);
		expect(get(premiumAnswer)).toBeNull();
		expect(localStorage.getItem('spoorsny.premium:b')).toBeNull();

		// A comes back, still with no signal, and has what they had.
		await signOut();
		signInAs('a');
		await flush();
		expect(get(isPremium)).toBe(true);
	});

	it('an answer that arrives after signing out is not kept for whoever is there now', async () => {
		let release: (r: Response) => void = () => {};
		answer = () => new Promise<Response>((r) => { release = r; });
		signInAs('a');
		start();
		await flush();
		await signOut();
		release(json(paid(NOW + 10 * DAY)));
		await flush();
		expect(get(premiumAnswer)).toBeNull();
		expect(localStorage.getItem('spoorsny.premium:a')).toBeNull();
	});

	it('signedOutIsAlwaysFree', async () => {
		localStorage.setItem('spoorsny.premium:u1', JSON.stringify(kept(paid(NOW + 10 * DAY))));
		start();
		await flush();
		expect(get(isPremium)).toBe(false);
		expect(get(premiumAnswer)).toBeNull();
		expect(await refreshPremium()).toBe(false);
		expect(asked).toBe(0);
	});

	it('the photo limit follows the answer, and the kept one where there is no signal', async () => {
		signInAs('u1');
		start();
		await flush();
		expect(get(photoLimit)).toBe(100);
		answer = () => json(free());
		await refreshPremium();
		expect(get(photoLimit)).toBe(20);
		answer = () => json(paid(NOW + 10 * DAY));
		await refreshPremium();
		stop!();
		await signOut();
		expect(get(photoLimit)).toBe(20);

		answer = () => { throw new TypeError('offline'); };
		start();
		signInAs('u1');
		await flush();
		expect(get(photoLimit)).toBe(100);
	});

	it('the supporter badge is switched on the server, and its answer is kept', async () => {
		answer = () => json(paid(NOW + 10 * DAY, { supporterBadge: true }));
		signInAs('u1');
		start();
		await flush();
		badge = (show) => json(paid(NOW + 10 * DAY, { supporterBadge: show }));
		expect(await showSupporterBadge(false)).toBe(true);
		expect(get(premiumAnswer)?.supporterBadge).toBe(false);
		badge = () => { throw new TypeError('offline'); };
		expect(await showSupporterBadge(true)).toBe(false);
		expect(get(premiumAnswer)?.supporterBadge).toBe(false);
	});

	it('a damaged kept answer is read as none', async () => {
		answer = () => { throw new TypeError('offline'); };
		for (const bad of ['{', 'null', '{"answer":{"premium":"yes"},"heardAt":1}', '{"answer":{"premium":true}}']) {
			localStorage.setItem('spoorsny.premium:u1', bad);
			signInAs('u1');
			start();
			await flush();
			expect(get(isPremium)).toBe(false);
			stop!();
			await signOut();
		}
	});

	it('itAsksOnSignInAndWhenThePageComesBack', async () => {
		start();
		await flush();
		expect(asked).toBe(0);

		signInAs('u1');
		await flush();
		expect(asked).toBe(1);

		// Back to the front within the minute: not asked again.
		now += 30_000;
		document.dispatchEvent(new Event('visibilitychange'));
		await flush();
		expect(asked).toBe(1);

		now += 31_000;
		document.dispatchEvent(new Event('visibilitychange'));
		await flush();
		expect(asked).toBe(2);

		stop!();
		now += 120_000;
		document.dispatchEvent(new Event('visibilitychange'));
		await flush();
		expect(asked).toBe(2);
	});

	it('with no server in this build it asks nothing and everyone is free', async () => {
		configureSession({ storage, baseUrl: null });
		signInAs('u1');
		start();
		await flush();
		expect(await refreshPremium()).toBe(false);
		expect(get(isPremium)).toBe(false);
	});
});
