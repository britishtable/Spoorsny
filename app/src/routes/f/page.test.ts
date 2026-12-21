import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, session, type StoredSession, type TokenStorage } from '$lib/account/session';
import { redeemHeldInvite } from '$lib/friends/invite';
import { followSessionForFriends } from '$lib/friends/follow-session';
import Page from './+page.svelte';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const TOKEN = 'B'.repeat(43);
let redeemAnswer: () => Response;
let redeemed: string[];

function signIn() {
	const saved: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const }
	};
	const storage: TokenStorage = { load: () => saved, save: () => {}, clear: () => {} };
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const p = new URL(req.url).pathname;
		if (p === '/api/v1/friends/invites/redeem') { redeemed.push((await req.json()).token); return redeemAnswer(); }
		if (p === '/api/v1/friends') return json({ friends: [], incoming: [], outgoing: [] });
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

// The same warning the reset page's test gets: SvelteKit objects to replaceState, which is how the token leaves the address bar.
beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	localStorage.clear();
	redeemed = [];
	redeemAnswer = () => json({ id: 'p1', displayName: 'Sam', initials: 'S', mutualFriends: 0, relation: 'FRIEND' });
	configureSession({ baseUrl: 'http://srv', fetch: (async () => new Response(null, { status: 404 })) as typeof fetch });
	location.hash = `#t=${TOKEN}`;
});
afterEach(() => { vi.restoreAllMocks(); configureSession({ baseUrl: null }); location.hash = ''; });

describe('invite page', () => {
	it('says the link is incomplete when it has no token', async () => {
		location.hash = '';
		render(Page);
		expect(await screen.findByText("This invite link isn't complete. Ask your friend to send it again.")).toBeTruthy();
	});

	it('signed out: offers to sign in, holding the token, and takes it out of the address bar', async () => {
		render(Page);
		expect(await screen.findByText('Sign in or create an account to become friends.')).toBeTruthy();
		expect(location.hash).toBe('');
		const link = screen.getByRole('link', { name: 'Sign in or create an account' });
		// A real click would navigate, which the test browser does not do.
		link.addEventListener('click', (e) => e.preventDefault());
		await fireEvent.click(link);
		expect(JSON.parse(localStorage.getItem('spoorsny.invite')!).token).toBe(TOKEN);
		expect(link.getAttribute('href')).toMatch(/\/account$/);
	});

	/** Signed in with the page open: the question, then the tap that makes friends. */
	async function agree() {
		await fireEvent.click(await screen.findByRole('button', { name: 'Become friends' }));
	}

	it('signedInNothingIsRedeemedUntilTheButtonIsPressed', async () => {
		signIn();
		render(Page);
		expect(await screen.findByText('Someone invited you to be friends on Spoorsny.')).toBeTruthy();
		await new Promise((r) => setTimeout(r, 20));
		expect(redeemed).toEqual([]);
		expect(location.hash).toBe('');
		await agree();
		expect(await screen.findByText('You and Sam are now friends.')).toBeTruthy();
		expect(redeemed).toEqual([TOKEN]);
		expect(screen.getByRole('link', { name: 'See your friends' }).getAttribute('href')).toMatch(/\/friends$/);
	});

	it('notNowRedeemsNothing', async () => {
		signIn();
		render(Page);
		const notNow = await screen.findByRole('link', { name: 'Not now' });
		expect(notNow.getAttribute('href')).toMatch(/\/$/);
		notNow.addEventListener('click', (e) => e.preventDefault());
		await fireEvent.click(notNow);
		await new Promise((r) => setTimeout(r, 20));
		expect(redeemed).toEqual([]);
		expect(localStorage.getItem('spoorsny.invite')).toBeNull();
	});

	it('theHeldInviteRoundTripStillRedeemsWithoutATap', async () => {
		render(Page);
		const link = await screen.findByRole('link', { name: 'Sign in or create an account' });
		link.addEventListener('click', (e) => e.preventDefault());
		await fireEvent.click(link);
		// What the layout does when the person signs in on the account page.
		const goToFriends = vi.fn();
		const stop = followSessionForFriends({ session, redeemHeld: redeemHeldInvite, refresh: async () => {}, goToFriends });
		signIn();
		await waitFor(() => expect(goToFriends).toHaveBeenCalled());
		expect(redeemed).toEqual([TOKEN]);
		stop();
	});

	it('aSecondInviteArrivingOnTheOpenPageStartsAgainAtTheQuestion', async () => {
		const SECOND = 'C'.repeat(43);
		redeemAnswer = () => json({ id: 'p1', displayName: 'A-name', initials: 'A', mutualFriends: 0, relation: 'FRIEND' });
		signIn();
		render(Page);
		await agree();
		expect(await screen.findByText('You and A-name are now friends.')).toBeTruthy();
		redeemAnswer = () => json({ id: 'p2', displayName: 'B-name', initials: 'B', mutualFriends: 0, relation: 'FRIEND' });
		location.hash = `#t=${SECOND}`;
		window.dispatchEvent(new HashChangeEvent('hashchange'));
		expect(await screen.findByText('Someone invited you to be friends on Spoorsny.')).toBeTruthy();
		expect(screen.queryByText('You and A-name are now friends.')).toBeNull();
		expect(redeemed).toEqual([TOKEN]);
		await agree();
		expect(await screen.findByText('You and B-name are now friends.')).toBeTruthy();
		expect(redeemed).toEqual([TOKEN, SECOND]);
		expect(location.hash).toBe('');
	});

	it('theSameLinkAgainAfterSuccessLeavesTheResultAndCallsNothing', async () => {
		signIn();
		render(Page);
		await agree();
		expect(await screen.findByText('You and Sam are now friends.')).toBeTruthy();
		location.hash = `#t=${TOKEN}`;
		window.dispatchEvent(new HashChangeEvent('hashchange'));
		await new Promise((r) => setTimeout(r, 20));
		expect(screen.getByText('You and Sam are now friends.')).toBeTruthy();
		expect(redeemed).toEqual([TOKEN]);
		expect(location.hash).toBe('');
	});

	it('theSameLinkAgainAfterAProblemStartsAgain', async () => {
		redeemAnswer = () => json({ detail: 'Something broke.' }, 500);
		signIn();
		render(Page);
		await agree();
		expect(await screen.findByRole('alert')).toBeTruthy();
		location.hash = `#t=${TOKEN}`;
		window.dispatchEvent(new HashChangeEvent('hashchange'));
		expect(await screen.findByText('Someone invited you to be friends on Spoorsny.')).toBeTruthy();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('strippingTheTokenDoesNotRestartThePage', async () => {
		signIn();
		render(Page);
		await agree();
		expect(await screen.findByText('You and Sam are now friends.')).toBeTruthy();
		// What the browser fires when the hash goes: nothing in it, so nothing happens.
		window.dispatchEvent(new HashChangeEvent('hashchange'));
		await new Promise((r) => setTimeout(r, 20));
		expect(redeemed).toEqual([TOKEN]);
		expect(screen.getByText('You and Sam are now friends.')).toBeTruthy();
	});

	it('signed in: shows the server sentence when it fails', async () => {
		redeemAnswer = () => json({ detail: "That's your own invite link." }, 400);
		signIn();
		render(Page);
		await agree();
		expect((await screen.findByRole('alert')).textContent).toBe("That's your own invite link.");
		expect(document.body.textContent).not.toContain(TOKEN);
		expect(location.hash).toBe('');
	});

});
