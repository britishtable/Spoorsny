import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { configureSession, restoreSession } from '$lib/account/session';
import type { StoredSession } from '$lib/account/session';

vi.mock('$lib/api/config', () => ({ apiBaseUrl: () => 'http://srv' }));

import Page from './+page.svelte';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let sent: { path: string; body: unknown }[] = [];
let answer: () => Response;

const thandi: StoredSession = {
	accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600000).toISOString(), refreshToken: 'r',
	user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' }
};

/** Sets up the page's server; signed in as Thandi unless told otherwise. */
function start(signedIn = true) {
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const path = new URL(req.url).pathname;
		if (path === '/api/v1/me') return json({ id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER', verified: true });
		sent.push({ path, body: await req.json() });
		return answer();
	}) as typeof fetch;
	const saved = signedIn ? thandi : null;
	configureSession({ storage: { load: () => saved, save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

beforeEach(() => {
	sent = [];
	answer = () => new Response(null, { status: 204 });
	location.hash = '#token=tok-123';
});

describe('verify email page', () => {
	it('confirms only when the signed-in hiker taps Confirm, then clears the token from the address bar', async () => {
		start();
		render(Page);
		expect(screen.getByText(/Thandi/)).toBeTruthy();
		expect(sent).toEqual([]); // opening the link alone does nothing: a mail scanner can't confirm it
		await fireEvent.click(screen.getByRole('button', { name: /confirm/i }));
		expect((await screen.findByRole('status')).textContent).toMatch(/email address is confirmed/i);
		expect(sent).toEqual([{ path: '/api/v1/me/email-verification/confirm', body: { token: 'tok-123' } }]);
		expect(location.hash).toBe('');
	});

	it('signed out, asks the hiker to sign in first and sends nothing', () => {
		start(false);
		render(Page);
		expect(screen.getByText(/sign in/i)).toBeTruthy();
		expect(screen.queryByRole('button', { name: /confirm/i })).toBeNull();
		expect(sent).toEqual([]);
		expect(location.hash).toBe('#token=tok-123'); // kept, so the link still works after signing in
	});

	it('says a spent link is spent and where to ask for a new one', async () => {
		start();
		answer = () => json({ detail: 'This link has expired or was already used. Ask for a new one on the Account page.' }, 400);
		render(Page);
		await fireEvent.click(screen.getByRole('button', { name: /confirm/i }));
		expect((await screen.findByRole('alert')).textContent).toMatch(/expired or was already used/i);
		expect(screen.getByRole('link', { name: /account/i }).getAttribute('href')).toMatch(/\/account$/);
	});

	it('opened without a link, says so and asks nothing', () => {
		start();
		location.hash = '';
		render(Page);
		expect(screen.getByText(/open the link in the email/i)).toBeTruthy();
		expect(sent).toEqual([]);
	});
});
