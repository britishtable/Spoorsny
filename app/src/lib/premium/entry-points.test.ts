import { render, screen } from '@testing-library/svelte';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, signOut } from '$lib/account/session';

const m = vi.hoisted(() => ({ buying: true, leave: vi.fn(async () => {}), page: { route: { id: '/settings' as string } } }));
vi.mock('$lib/premium/store', async (real) => ({ ...(await real<object>()), get BUYING() { return m.buying; } }));
vi.mock('$lib/api/config', () => ({ apiBaseUrl: () => 'http://srv' }));
vi.mock('$app/state', () => ({ page: m.page }));
vi.mock('$lib/premium/buy', () => ({ leaveStore: m.leave }));
import { fireEvent } from '@testing-library/svelte';
import Settings from '../../routes/settings/+page.svelte';
import Account from '../../routes/account/+page.svelte';
import PremiumNotice from '$lib/components/PremiumNotice.svelte';
import { premiumAnswer, startPremium, type PremiumAnswer } from './entitlement';

const soon = new Date(Date.now() + 86_400_000).toISOString();
const a = (over: Partial<PremiumAnswer> = {}) => ({
	premium: false, until: null, periodEnd: null, state: null, plan: null, source: null, willRenew: false, trial: false, graceEndsAt: null,
	canBuy: true, playAvailable: true, testerPrice: false, foundingTester: false, trialAvailable: true, asOf: new Date().toISOString(), ...over
});
const trial = a({ premium: true, state: 'TRIAL', plan: 'YEARLY', source: 'PLAY', trial: true, willRenew: true, until: soon, periodEnd: soon, canBuy: false });
let stop = () => {};

async function signedIn(answer: unknown) {
	configureSession({
		storage: {
			load: () => ({ accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
				user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' } }),
			save: () => {}, clear: () => {}
		},
		fetch: (async (input: RequestInfo | URL) => new Response(JSON.stringify(
			new URL((input as Request).url).pathname === '/api/v1/me/premium' ? answer : { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' }
		), { headers: { 'content-type': 'application/json' } })) as typeof fetch,
		baseUrl: 'http://srv'
	});
	stop = startPremium();
	restoreSession();
	await vi.waitFor(() => expect(get(premiumAnswer)).not.toBe(null));
}

beforeEach(() => { m.buying = true; m.page.route.id = '/settings'; localStorage.clear(); });
afterEach(async () => { stop(); stop = () => {}; await signOut(); });

const wayIn = () => screen.queryAllByRole('link').filter((l) => /\/premium$/.test(l.getAttribute('href') ?? ''));

describe('the ways to the Premium page', () => {
	it('are in Settings and on the Account page for someone who may buy', async () => {
		await signedIn(a());
		const settings = render(Settings);
		expect(wayIn()).toHaveLength(1);
		settings.unmount();
		render(Account);
		expect(wayIn()).toHaveLength(1);
	});

	it('are nowhere when the server is not selling to this account', async () => {
		await signedIn(a({ playAvailable: false }));
		const settings = render(Settings);
		expect(wayIn()).toHaveLength(0);
		settings.unmount();
		render(Account);
		expect(wayIn()).toHaveLength(0);
	});

	it('are nowhere without the key, whoever is signed in', async () => {
		m.buying = false;
		await signedIn(trial);
		const settings = render(Settings);
		expect(wayIn()).toHaveLength(0);
		expect(screen.queryByText(/Premium/)).toBe(null);
		settings.unmount();
		const account = render(Account);
		expect(wayIn()).toHaveLength(0);
		account.unmount();
		const { container } = render(PremiumNotice);
		expect(container.textContent!.trim()).toBe('');
	});

	it('are nowhere for someone signed out: only the account can say whether Premium is on sale to it', () => {
		render(Settings);
		expect(wayIn()).toHaveLength(0);
		expect(screen.queryByText(/Premium/)).toBe(null);
	});
});

describe('deleting an account', () => {
	it('warns someone Google Play goes on charging, with the way to stop it', async () => {
		await signedIn(trial);
		render(Account);
		await fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
		expect(screen.getByText(/billed by Google Play\. We'll ask Google Play to cancel it when your account is deleted\./)).toBeTruthy();
		expect(screen.getByRole('link', { name: 'Cancel in Google Play' }).getAttribute('href')).toContain('play.google.com/store/account/subscriptions');
	});

	it('has the store let go of the account once it is gone', async () => {
		await signedIn(trial);
		render(Account);
		await fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } });
		expect(m.leave).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
		await vi.waitFor(() => expect(m.leave).toHaveBeenCalledOnce());
	});

	it('says nothing of it to anyone else', async () => {
		await signedIn(a());
		render(Account);
		await fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
		expect(screen.queryByText(/Google Play/)).toBe(null);
	});
});

describe('the notice', () => {
	it('is said once, and closed for good', async () => {
		await signedIn(trial);
		const first = render(PremiumNotice);
		expect(screen.getByRole('status').textContent).toContain('Your free week of Premium ends on');
		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		expect(screen.queryByRole('status')).toBe(null);
		first.unmount();
		render(PremiumNotice);
		expect(screen.queryByRole('status')).toBe(null);
	});

	it('is never over the map, and the Premium page itself is the end of it', async () => {
		await signedIn(trial);
		m.page.route.id = '/';
		const map = render(PremiumNotice);
		expect(screen.queryByRole('status')).toBe(null);
		map.unmount();
		m.page.route.id = '/premium';
		const page = render(PremiumNotice);
		expect(screen.queryByRole('status')).toBe(null);
		page.unmount();
		m.page.route.id = '/settings';
		render(PremiumNotice);
		expect(screen.queryByRole('status')).toBe(null);
	});
});
