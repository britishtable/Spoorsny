import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, signOut } from '$lib/account/session';

const fake = vi.hoisted(() => ({ connect: vi.fn(), plans: vi.fn(), buy: vi.fn(), restore: vi.fn(), leave: vi.fn() }));
vi.mock('./store', () => ({ openStore: async () => fake, openedStore: () => opened }));
let opened: Promise<typeof fake> | null = null;
import { buy, leaveStore, restore, resumePurchase } from './buy';
import { isPremium, startPremium } from './entitlement';

const BEGUN = 'spoorsny.premiumBegun';
const paid = { premium: true, until: '2099-01-01T00:00:00Z', periodEnd: '2099-01-01T00:00:00Z', state: 'ACTIVE', plan: 'YEARLY', source: 'PLAY', willRenew: true, asOf: new Date().toISOString() };
const free = { premium: false, until: null, state: null, asOf: new Date().toISOString() };
let refresh: () => Response;
let asked: string[];
let stop: () => void;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
	localStorage.clear();
	for (const f of Object.values(fake)) f.mockReset().mockResolvedValue('done');
	asked = [];
	refresh = () => json(paid);
	configureSession({
		storage: {
			load: () => ({ accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
				user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' } }),
			save: () => {}, clear: () => {}
		},
		fetch: (async (input: RequestInfo | URL) => {
			const req = input as Request;
			const path = new URL(req.url).pathname;
			asked.push(`${req.method} ${path}`);
			return path.endsWith('/refresh') ? refresh() : json(free);
		}) as typeof fetch,
		baseUrl: 'http://srv'
	});
	stop = startPremium();
	restoreSession();
});
afterEach(async () => { stop(); await signOut(); });

describe('buying', () => {
	it("is premium once the server says so, and it is the signed-in account's", async () => {
		expect(await buy('yearly', { trial: true })).toBe('premium');
		expect(fake.connect).toHaveBeenCalledWith('u1');
		expect(fake.buy).toHaveBeenCalledWith('yearly', { trial: true });
		expect(asked).toContain('POST /api/v1/me/premium/refresh');
		expect(get(isPremium)).toBe(true);
		expect(localStorage.getItem(BEGUN)).toBe(null);
	});

	it('Google saying yes gives nothing until our server has heard, and it is looked at again at the next start', async () => {
		refresh = () => json({ detail: 'no' }, 503);
		expect(await buy('yearly', { trial: true })).toBe('waiting');
		expect(get(isPremium)).toBe(false);
		expect(localStorage.getItem(BEGUN)).not.toBe(null);

		refresh = () => json(paid);
		await resumePurchase();
		expect(fake.restore).toHaveBeenCalledOnce();
		expect(get(isPremium)).toBe(true);
		expect(localStorage.getItem(BEGUN)).toBe(null);
	});

	it('a server that has not heard yet is not "nothing" to someone who has just paid', async () => {
		refresh = () => json(free);
		expect(await buy('yearly', { trial: true })).toBe('waiting');
	});

	it("says when the subscription is another account's", async () => {
		refresh = () => json({ detail: 'x' }, 409);
		expect(await buy('yearly', { trial: true })).toBe('elsewhere');
		expect(localStorage.getItem(BEGUN)).toBe(null);
	});

	it('cancelled asks the server nothing, and is looked at once more at the next start only', async () => {
		fake.buy.mockResolvedValue('cancelled');
		expect(await buy('yearly', { trial: true })).toBe('cancelled');
		expect(asked).not.toContain('POST /api/v1/me/premium/refresh');
		refresh = () => json(free);
		await resumePurchase();
		await resumePurchase();
		expect(fake.restore).toHaveBeenCalledOnce();
	});

	it('one cut short is looked for at each start until somebody can answer, and no longer than Google keeps it', async () => {
		fake.buy.mockResolvedValue('cancelled'); // the bank's app closed Google's sheet
		await buy('yearly', { trial: true });
		fake.restore.mockResolvedValue('offline');
		await resumePurchase();
		expect(localStorage.getItem(BEGUN)).not.toBe(null);
		fake.connect.mockRejectedValueOnce(new Error('no'));
		await resumePurchase();
		expect(localStorage.getItem(BEGUN)).not.toBe(null);
		fake.restore.mockResolvedValue('done');
		refresh = () => json({ detail: 'no' }, 503);
		await resumePurchase();
		expect(localStorage.getItem(BEGUN)).not.toBe(null);

		refresh = () => json(paid);
		await resumePurchase();
		expect(get(isPremium)).toBe(true);
		expect(localStorage.getItem(BEGUN)).toBe(null);

		await buy('yearly', { trial: true });
		const b = JSON.parse(localStorage.getItem(BEGUN)!);
		localStorage.setItem(BEGUN, JSON.stringify({ ...b, at: Date.now() - 5 * 86_400_000 }));
		fake.restore.mockClear();
		await resumePurchase();
		expect(fake.restore).not.toHaveBeenCalled();
		expect(localStorage.getItem(BEGUN)).toBe(null);
	});

	it("one that turns out to be another account's is not looked for again", async () => {
		fake.buy.mockResolvedValue('pending');
		await buy('yearly', { trial: true });
		fake.restore.mockResolvedValue('elsewhere');
		await resumePurchase();
		expect(localStorage.getItem(BEGUN)).toBe(null);
	});

	it('a payment still to come is waited for', async () => {
		fake.buy.mockResolvedValue('pending');
		expect(await buy('yearly', { trial: true })).toBe('pending');
		expect(localStorage.getItem(BEGUN)).not.toBe(null);
	});

	it('a store that cannot be opened is a failure, not a crash', async () => {
		fake.connect.mockRejectedValue(new Error('no'));
		expect(await buy('yearly', { trial: true })).toBe('failed');
		expect(await restore()).toBe('failed');
	});
});

describe('when the account is deleted', () => {
	it('the store lets go of it and nothing is left to look for; a store never opened stays shut', async () => {
		fake.buy.mockResolvedValue('pending');
		await buy('yearly', { trial: true });
		await leaveStore();
		expect(localStorage.getItem(BEGUN)).toBe(null);
		expect(fake.leave).not.toHaveBeenCalled();
		opened = Promise.resolve(fake);
		fake.leave.mockRejectedValue(new Error('no'));
		await leaveStore(); // never throws
		expect(fake.leave).toHaveBeenCalledOnce();
		opened = null;
	});
});

describe('restoring', () => {
	it('finds it, or finds nothing', async () => {
		expect(await restore()).toBe('premium');
		refresh = () => json(free);
		expect(await restore()).toBe('nothing');
		fake.restore.mockResolvedValue('elsewhere');
		expect(await restore()).toBe('elsewhere');
	});
});

describe('at start-up', () => {
	it('opens no store when nothing was begun, or someone else began it, or it is long past', async () => {
		await resumePurchase();
		localStorage.setItem(BEGUN, JSON.stringify({ user: 'u2', at: Date.now() }));
		await resumePurchase();
		expect(localStorage.getItem(BEGUN)).not.toBe(null); // theirs, for when they sign in again
		localStorage.setItem(BEGUN, JSON.stringify({ user: 'u1', at: Date.now() - 5 * 86_400_000 }));
		await resumePurchase();
		expect(localStorage.getItem(BEGUN)).toBe(null);
		expect(fake.connect).not.toHaveBeenCalled();
	});
});
