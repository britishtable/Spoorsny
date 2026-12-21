import { render, screen } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { configureSession } from '$lib/account/session';

vi.mock('$lib/api/config', () => ({ apiBaseUrl: () => 'http://srv' }));

import Page from './+page.svelte';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let sent: { path: string; body: unknown }[] = [];
let answer: () => Response;

beforeEach(() => {
	sent = [];
	answer = () => new Response(null, { status: 204 });
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		sent.push({ path: new URL(req.url).pathname, body: await req.json() });
		return answer();
	}) as typeof fetch;
	configureSession({ fetch: f, baseUrl: 'http://srv' });
	location.hash = '#token=tok-123';
});

describe('verify email page', () => {
	it('confirms the address with the token from the link at once, and clears it from the address bar', async () => {
		render(Page);
		expect((await screen.findByRole('status')).textContent).toMatch(/email address is confirmed/i);
		expect(sent).toEqual([{ path: '/api/v1/auth/email-verification/confirm', body: { token: 'tok-123' } }]);
		expect(location.hash).toBe('');
	});

	it('says a spent link is spent and where to ask for a new one', async () => {
		answer = () => json({ detail: 'This link has expired or was already used. Ask for a new one on the Account page.' }, 400);
		render(Page);
		expect((await screen.findByRole('alert')).textContent).toMatch(/expired or was already used/i);
		expect(screen.getByRole('link', { name: /account/i }).getAttribute('href')).toMatch(/\/account$/);
	});

	it('opened without a link, says so and asks nothing', () => {
		location.hash = '';
		render(Page);
		expect(screen.getByText(/open the link in the email/i)).toBeTruthy();
		expect(sent).toEqual([]);
	});
});
