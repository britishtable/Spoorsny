import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PremiumAnswer } from '$lib/premium/entitlement';

const m = vi.hoisted(() => ({
	buying: true, session: null as never, verified: null as never, answer: null as never,
	refresh: vi.fn(), settings: vi.fn(), plans: vi.fn(), buy: vi.fn(), restore: vi.fn()
}));
vi.mock('$lib/premium/store', async (real) => ({ ...(await real<object>()), get BUYING() { return m.buying; } }));
vi.mock('$lib/account/session', async () => {
	const { writable } = await import('svelte/store');
	(m as Record<string, unknown>).session = writable(null);
	(m as Record<string, unknown>).verified = writable(null);
	return { session: m.session, verified: m.verified, loadAccountSettings: m.settings };
});
vi.mock('$lib/premium/entitlement', async () => {
	const { writable } = await import('svelte/store');
	(m as Record<string, unknown>).answer = writable(null);
	return { premiumAnswer: m.answer, refreshPremium: m.refresh };
});
vi.mock('$lib/premium/buy', () => ({ myStore: async () => ({ plans: m.plans }), buy: m.buy, restore: m.restore }));
import Page from './+page.svelte';

type W<T> = ReturnType<typeof writable<T>>;
const session = () => m.session as unknown as W<unknown>;
const verified = () => m.verified as unknown as W<boolean | null>;
const answer = () => m.answer as unknown as W<PremiumAnswer | null>;

const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
const a = (over: Partial<PremiumAnswer> = {}): PremiumAnswer => ({
	premium: false, until: null, periodEnd: null, state: null, plan: null, source: null, willRenew: false, trial: false, graceEndsAt: null,
	canBuy: true, playAvailable: true, testerPrice: false, foundingTester: false, trialAvailable: true, freeRegionGroup: null,
	freeRegionChangeFrom: null, limits: { photosPerHike: 20, photoBytes: 1 }, asOf: new Date().toISOString(), ...over
});
const sub = (over: Partial<PremiumAnswer> = {}) =>
	a({ premium: true, until: soon, periodEnd: soon, state: 'ACTIVE', plan: 'YEARLY', source: 'PLAY', willRenew: true, canBuy: false, trialAvailable: false, ...over });
const PLANS = [
	{ id: 'monthly', price: 'R 49,00', perMonth: null, trialDays: 7 },
	{ id: 'yearly', price: 'R 399,00', perMonth: 'R 33,25', trialDays: 7 },
	{ id: 'yearly-tester', price: 'R 299,00', perMonth: 'R 24,92', trialDays: 7 }
];
const text = () => document.body.textContent!.replace(/\s+/g, ' ');

function show(answered: PremiumAnswer | null, opts: { signedIn?: boolean; verified?: boolean | 'unknown' } = {}) {
	session().set(opts.signedIn === false ? null : { id: 'u1', displayName: 'Thandi' });
	verified().set(opts.verified === 'unknown' ? null : (opts.verified ?? true));
	answer().set(answered);
	render(Page);
}

beforeEach(() => {
	m.buying = true;
	m.refresh.mockReset().mockResolvedValue(true);
	m.settings.mockReset().mockResolvedValue(undefined);
	m.plans.mockReset().mockResolvedValue(PLANS);
	m.buy.mockReset().mockResolvedValue('premium');
	m.restore.mockReset().mockResolvedValue('nothing');
});

describe('for someone who may buy', () => {
	it('shows the yearly plan first, the whole of the terms, and one button', async () => {
		show(a());
		const button = await screen.findByRole('button', { name: 'Start 7 days free' });
		const radios = screen.getAllByRole('radio') as HTMLInputElement[];
		expect(radios.map((r) => r.value)).toEqual(['yearly', 'monthly']);
		expect(radios[0].checked).toBe(true);
		expect(text()).toContain("7 days free, then R 399,00 a year until you cancel. Renews each year. Cancel any time in Google Play. We'll remind you two days before the first charge.");
		expect(text()).toContain('R 33,25 a month');
		expect(text()).toContain("You don't need Premium to use Spoorsny.");
		await fireEvent.click(button);
		expect(m.buy).toHaveBeenCalledWith('yearly', { trial: true });
		expect(await screen.findByText('Thank you. Your Premium is on.')).toBeTruthy();
	});

	it('the monthly plan has its own terms', async () => {
		show(a());
		await fireEvent.click(await screen.findByRole('radio', { name: /R 49,00 a month/ }));
		expect(text()).toContain('then R 49,00 a month until you cancel. Renews each month.');
		await fireEvent.click(screen.getByRole('button', { name: 'Start 7 days free' }));
		expect(m.buy).toHaveBeenCalledWith('monthly', { trial: true });
	});

	it('no free week for an account that has had one, or that Google offers none', async () => {
		show(a({ trialAvailable: false }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Subscribe' }));
		expect(m.buy).toHaveBeenCalledWith('yearly', { trial: false });
		expect(text()).not.toContain('days free');
	});

	it("a closed tester sees their price in the ordinary one's place", async () => {
		show(a({ foundingTester: true, testerPrice: true }));
		await screen.findByRole('button', { name: 'Start 7 days free' });
		expect((screen.getAllByRole('radio') as HTMLInputElement[]).map((r) => r.value)).toEqual(['yearly-tester', 'monthly']);
		expect(text()).toContain('Thank you for testing. Your price is R 299,00 a year for as long as you stay subscribed.');
		expect(text()).toContain('Closed tester price');
		expect(text()).not.toContain('399');
	});

	it('nobody else is shown the tester price', async () => {
		show(a());
		await screen.findByRole('button', { name: 'Start 7 days free' });
		expect(text()).not.toContain('299');
	});

	it('says what went wrong, and says nothing to someone who changed their mind', async () => {
		show(a());
		const button = await screen.findByRole('button', { name: 'Start 7 days free' });
		for (const [outcome, says] of [
			['elsewhere', "This Google account's subscription belongs to another Spoorsny account. Sign in to that one, or write to us."],
			['offline', "Google Play couldn't be reached. Try again with signal."],
			['failed', "Google Play couldn't finish that, and you haven't subscribed. Try again."]
		]) {
			m.buy.mockResolvedValueOnce(outcome);
			await fireEvent.click(button);
			await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(says));
		}
		m.buy.mockResolvedValueOnce('cancelled');
		await fireEvent.click(button);
		await waitFor(() => expect(screen.queryByRole('alert')).toBe(null));
	});

	it('does not sell it again while the first one is on its way', async () => {
		show(a());
		const button = await screen.findByRole('button', { name: 'Start 7 days free' }) as HTMLButtonElement;
		m.buy.mockResolvedValueOnce('pending');
		await fireEvent.click(button);
		await screen.findByText(/still waiting for your payment/);
		expect(button.disabled).toBe(true);
	});

	it('restores', async () => {
		show(a());
		await fireEvent.click(await screen.findByRole('button', { name: 'Restore purchases' }));
		expect(await screen.findByText("We found no Premium subscription on this phone's Google account.")).toBeTruthy();
	});
});

describe('for someone who may not', () => {
	it('signed out: asks them to sign in, and asks Google nothing', () => {
		show(null, { signedIn: false });
		expect(screen.getByRole('link', { name: 'Sign in to subscribe' }).getAttribute('href')).toContain('/account');
		expect(text()).toContain('Premium belongs to your account, so it follows you to a new phone.');
		expect(m.plans).not.toHaveBeenCalled();
	});

	it('an address not confirmed yet comes first', () => {
		show(a(), { verified: false });
		expect(text()).toContain('Confirm your email address before you subscribe');
		expect(screen.queryByRole('button')).toBe(null);
		expect(m.plans).not.toHaveBeenCalled();
	});

	it('not known to be confirmed is not confirmed: nothing to buy until the server says', async () => {
		show(a(), { verified: 'unknown' });
		expect(await screen.findByText('Connect to see prices.')).toBeTruthy();
		expect(screen.queryByRole('button', { name: /free|Subscribe/ })).toBe(null);
		expect(m.plans).not.toHaveBeenCalled();

		m.settings.mockImplementation(async () => { verified().set(true); });
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(await screen.findByRole('button', { name: 'Start 7 days free' })).toBeTruthy();
		expect(m.plans).toHaveBeenCalledOnce();
	});

	it('not on sale for this account', async () => {
		show(a({ canBuy: false }));
		expect(await screen.findByText("Premium isn't on sale for your account yet.")).toBeTruthy();
		expect(m.plans).not.toHaveBeenCalled();
	});

	it('with no signal, says to connect, and the lists are still there', async () => {
		m.plans.mockRejectedValueOnce(new Error('offline'));
		show(a());
		expect(await screen.findByText('Connect to see prices.')).toBeTruthy();
		expect(text()).toContain('What stays free');
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(await screen.findByRole('button', { name: 'Start 7 days free' })).toBeTruthy();
	});

	it('never heard from the server: says to connect', async () => {
		m.refresh.mockResolvedValue(false);
		show(null);
		expect(await screen.findByText('Connect to see prices.')).toBeTruthy();
	});
});

describe('for a subscriber', () => {
	it('shows the plan and where to manage it, and nothing to buy', () => {
		show(sub());
		expect(text()).toContain('Yearly plan');
		expect(text()).toContain('Renews on');
		expect(screen.getByRole('link', { name: 'Manage in Google Play' }).getAttribute('href'))
			.toBe('https://play.google.com/store/account/subscriptions?sku=premium&package=za.spoorsny.app');
		expect(screen.queryByRole('button')).toBe(null);
		expect(m.plans).not.toHaveBeenCalled();
	});

	it('on hold: how to fix it, and nothing to buy', () => {
		show(sub({ state: 'ON_HOLD', premium: false, until: null, periodEnd: new Date(0).toISOString() }));
		expect(text()).toContain('so Premium is off. Fix the payment in Google Play');
		expect(screen.queryByRole('button')).toBe(null);
	});

	it('cancelled: may be turned back on', () => {
		show(sub({ state: 'CANCELLED', willRenew: false }));
		expect(text()).toContain('You can turn renewal back on in Google Play until then.');
	});

	it('monthly may move to yearly, told when it is charged', async () => {
		show(sub({ plan: 'MONTHLY' }));
		const button = await screen.findByRole('button', { name: 'Switch to yearly' });
		expect(text()).toMatch(/Google Play charges it on \d+ \w+, when the month you've paid for ends/);
		await fireEvent.click(button);
		expect(m.buy).toHaveBeenCalledWith('yearly', { trial: false, from: 'monthly' });
	});

	it('paid by card: says so, with nothing that leads to the website or to a payment', () => {
		show(sub({ source: 'WEB', plan: 'MONTHLY' }));
		expect(text()).toContain('Paid by card through your Spoorsny account.');
		expect(text()).not.toContain('Google Play');
		expect(screen.queryByRole('link', { name: /Google Play/ })).toBe(null);
		expect(m.plans).not.toHaveBeenCalled();
	});

	it('free for testing: says so, and may still subscribe', async () => {
		show(a({ premium: true, until: soon, foundingTester: true, testerPrice: true }));
		expect(text()).toMatch(/You have Premium free until \d+ \w+\. Thank you for testing\./);
		expect(await screen.findByRole('button', { name: 'Start 7 days free' })).toBeTruthy();
	});
});

it('never mentions the website, a card or paying anywhere but Google Play', async () => {
	const states = [a(), a({ canBuy: false }), sub(), sub({ state: 'TRIAL', trial: true }), sub({ state: 'CANCELLED', willRenew: false }),
		sub({ state: 'GRACE', graceEndsAt: soon }), sub({ state: 'ON_HOLD', premium: false }), sub({ plan: 'MONTHLY' }), sub({ source: 'WEB' })];
	for (const s of states) {
		document.body.innerHTML = '';
		show(s);
		await waitFor(() => expect(text()).not.toContain('Asking Google Play'));
		expect(text()).not.toMatch(/website|spoorsny\.app|online shop|paystack|by card(?! through your Spoorsny account)/i);
		for (const link of screen.getAllByRole('link')) {
			expect(link.getAttribute('href')).toMatch(/^(\/(account|privacy#premium)|https:\/\/play\.google\.com\/.*)$/);
		}
	}
});

it('names every feature this version has', () => {
	show(a());
	expect(text()).toContain('Every offline region, with its updates');
	expect(text()).toContain('One offline region, with its updates');
	expect(text()).toContain('100 photos on a hike, and 5 GB for them all');
	expect(text()).toContain('A supporter badge beside your name');
});

it('without the key there is nothing here', () => {
	m.buying = false;
	show(a());
	expect(text()).toContain("There's nothing here.");
	expect(screen.queryByRole('button')).toBe(null);
	expect(m.plans).not.toHaveBeenCalled();
});
