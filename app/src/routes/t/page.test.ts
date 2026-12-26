import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, type StoredSession, type TokenStorage } from '$lib/account/session';
import { premiumAnswer, startPremium } from '$lib/premium/entitlement';
import { clearTesterWelcome, holdTesterCode, useHeldTesterCode } from '$lib/premium/tester-code';
import Page from './+page.svelte';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const CODE = 'ABCDEFGHJK';
const answer = (over: Record<string, unknown> = {}) => ({
	premium: true, until: '2027-02-28T21:59:59Z', state: null, plan: null, source: null, willRenew: false, trial: false,
	graceEndsAt: null, canBuy: true, foundingTester: true, trialAvailable: true, playAvailable: false, testerPrice: false, periodEnd: null, freeRegionGroup: null,
	freeRegionChangeFrom: null, limits: { photosPerHike: 100, photoBytes: 5_000_000_000 }, asOf: '2026-12-24T10:00:00Z', ...over
});

let useAnswer: () => Response | Promise<Response>;
let sent: string[];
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
		if (p === '/api/v1/me/premium/tester-code') { sent.push((await req.json()).code); return useAnswer(); }
		if (p === '/api/v1/me/premium') return sent.length ? json(answer()) : json(answer({ premium: false, until: null, foundingTester: false }));
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

// SvelteKit objects to replaceState, which is how the code leaves the address bar.
beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	localStorage.clear();
	clearTesterWelcome();
	sent = [];
	useAnswer = () => json(answer());
	configureSession({ baseUrl: 'http://srv', fetch: (async () => new Response(null, { status: 404 })) as typeof fetch });
	stop = startPremium();
	location.hash = `#c=${CODE}`;
});
afterEach(() => { stop(); vi.restoreAllMocks(); configureSession({ baseUrl: null }); location.hash = ''; });

describe('tester page', () => {
	it('says the link is incomplete when it has no code, and offers no button', async () => {
		location.hash = '';
		render(Page);
		expect(await screen.findByText("This tester link isn't complete. Ask for it to be sent again.")).toBeTruthy();
		expect(screen.queryByRole('button')).toBeNull();
		expect(screen.queryByRole('link')).toBeNull();
	});

	it('signed out: offers to sign in, holding the code, and takes it out of the address bar', async () => {
		render(Page);
		expect(await screen.findByText('Sign in or create an account to use this tester code.')).toBeTruthy();
		expect(location.hash).toBe('');
		const link = screen.getByRole('link', { name: 'Sign in or create an account' });
		expect(link.getAttribute('href')).toMatch(/\/account$/);
		expect(localStorage.getItem('spoorsny.testerCode')).toBeNull();
		// A real click would navigate, which the test browser does not do.
		link.addEventListener('click', (e) => e.preventDefault());
		await fireEvent.click(link);
		expect(JSON.parse(localStorage.getItem('spoorsny.testerCode')!).code).toBe(CODE);
		expect(sent).toEqual([]);
	});

	it('signed in: says it is checking, then thanks them with the date', async () => {
		let release: (r: Response) => void = () => {};
		useAnswer = () => new Promise<Response>((r) => { release = r; });
		signIn();
		render(Page);
		expect(await screen.findByText('Checking the code…')).toBeTruthy();
		expect(location.hash).toBe('');
		await waitFor(() => expect(sent).toEqual([CODE]));
		release(json(answer()));
		expect(await screen.findByText('Thank you for testing Spoorsny. You have Premium until 28 February.')).toBeTruthy();
		expect(sent).toEqual([CODE]);
		expect(screen.getByRole('link', { name: 'Open the map' }).getAttribute('href')).toMatch(/\/$/);
		expect(screen.queryByRole('button')).toBeNull();
	});

	it('success refreshes the kept answer', async () => {
		signIn();
		await waitFor(() => expect(get(premiumAnswer)?.premium).toBe(false));
		render(Page);
		await screen.findByText(/Thank you for testing Spoorsny\./);
		expect(get(premiumAnswer)?.premium).toBe(true);
		expect(get(premiumAnswer)?.foundingTester).toBe(true);
	});

	it("a code that is no good shows the server's sentence and no button", async () => {
		useAnswer = () => json({ detail: "That code isn't valid any more." }, 404);
		signIn();
		render(Page);
		expect((await screen.findByRole('alert')).textContent).toBe("That code isn't valid any more.");
		expect(screen.queryByRole('button')).toBeNull();
		await new Promise((r) => setTimeout(r, 20));
		expect(sent).toEqual([CODE]);
	});

	it("too many tries shows the server's sentence", async () => {
		useAnswer = () => json({ detail: 'Too many tries. Try again in an hour.' }, 429);
		signIn();
		render(Page);
		expect((await screen.findByRole('alert')).textContent).toBe('Too many tries. Try again in an hour.');
		expect(screen.queryByRole('button')).toBeNull();
	});

	it('anything else says something went wrong, and Try again tries again', async () => {
		useAnswer = () => json({ detail: 'Internal server error' }, 500);
		signIn();
		render(Page);
		expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong. Try again.');
		useAnswer = () => json(answer());
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(await screen.findByText(/You have Premium until 28 February\./)).toBeTruthy();
		expect(sent).toEqual([CODE, CODE]);
	});

	it('with no signal, says so and offers to try again', async () => {
		useAnswer = () => { throw new TypeError('offline'); };
		signIn();
		render(Page);
		expect((await screen.findByRole('alert')).textContent).toBe("Can't reach Spoorsny right now. Check your signal and try again.");
		expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
	});

	it('a grant with no date is thanked without one', async () => {
		useAnswer = () => json(answer({ until: null }));
		signIn();
		render(Page);
		expect(await screen.findByText('Thank you for testing Spoorsny. You have Premium.')).toBeTruthy();
	});

	it('signing in on the open page uses the code without another tap', async () => {
		render(Page);
		await screen.findByText('Sign in or create an account to use this tester code.');
		signIn();
		expect(await screen.findByText(/Thank you for testing Spoorsny\./)).toBeTruthy();
		expect(sent).toEqual([CODE]);
	});

	it('a code held through sign-in is thanked for when the page opens with no code', async () => {
		// What the layout does once the person has signed in on the account page.
		holdTesterCode(CODE);
		signIn();
		expect((await useHeldTesterCode())?.premium).toBe(true);
		location.hash = '';
		const { unmount } = render(Page);
		expect(await screen.findByText('Thank you for testing Spoorsny. You have Premium until 28 February.')).toBeTruthy();
		expect(sent).toEqual([CODE]);
		// Shown once: coming back to the bare page later does not thank them again.
		unmount();
		render(Page);
		expect(await screen.findByText("This tester link isn't complete. Ask for it to be sent again.")).toBeTruthy();
	});

	it('a second link arriving on the open page starts again', async () => {
		useAnswer = () => json({ detail: "That code isn't valid any more." }, 404);
		signIn();
		render(Page);
		await screen.findByRole('alert');
		useAnswer = () => json(answer());
		location.hash = '#c=ZYXWVUTSRQ';
		window.dispatchEvent(new HashChangeEvent('hashchange'));
		expect(await screen.findByText(/Thank you for testing Spoorsny\./)).toBeTruthy();
		expect(sent).toEqual([CODE, 'ZYXWVUTSRQ']);
		expect(location.hash).toBe('');
	});
});
