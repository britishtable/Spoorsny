import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, type StoredSession, type TokenStorage } from '$lib/account/session';
import InviteCard from './InviteCard.svelte';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let minted: number;
let online: boolean;
let deleteAnswer: () => Response;
let failPost: boolean;

beforeEach(() => {
	localStorage.clear();
	minted = 0;
	online = true;
	failPost = false;
	deleteAnswer = () => new Response(null, { status: 204 });
	const saved: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const }
	};
	const storage: TokenStorage = { load: () => saved, save: () => {}, clear: () => {} };
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		if (!online) throw new TypeError('offline');
		if (req.method === 'DELETE') return deleteAnswer();
		if (failPost) throw new TypeError('offline');
		if (req.method === 'POST') { minted++; return json({ token: `tok${minted}`.padEnd(43, 'x'), expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() }); }
		return new Response(null, { status: 204 });
	}) as typeof fetch;
	configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
});
afterEach(() => { vi.restoreAllMocks(); configureSession({ baseUrl: null }); });

describe('InviteCard', () => {
	it('says it is making the link while it waits', async () => {
		render(InviteCard);
		expect(screen.getByRole('status').textContent).toBe('Making your link\u2026');
		await screen.findByRole('img', { name: 'QR code for your invite link' });
	});

	it('shows the QR code as an image named for the link, and the fixed words', async () => {
		render(InviteCard);
		const img = await screen.findByRole('img', { name: 'QR code for your invite link' });
		expect(img.tagName.toLowerCase()).toBe('svg');
		expect(img.querySelector('path')).not.toBeNull();
		expect(screen.getByRole('heading', { name: 'Invite a friend' })).toBeTruthy();
		expect(document.body.textContent).toContain('Anyone who opens this link can become your friend, so only give it to people you know. It works for 7 days.');
	});

	it('Reset asks first, then shows a different link', async () => {
		render(InviteCard);
		const before = (await screen.findByRole('img', { name: 'QR code for your invite link' })).innerHTML;
		await fireEvent.click(screen.getByRole('button', { name: 'Reset link' }));
		expect(screen.getByText('Reset your invite link? The old link and QR code stop working.')).toBeTruthy();
		expect(minted).toBe(1);
		await fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
		await waitFor(() => expect(minted).toBe(2));
		await waitFor(() => expect(screen.getByRole('img', { name: 'QR code for your invite link' }).innerHTML).not.toBe(before));
	});

	it('cancelling the question keeps the link', async () => {
		render(InviteCard);
		await screen.findByRole('img', { name: 'QR code for your invite link' });
		await fireEvent.click(screen.getByRole('button', { name: 'Reset link' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByText(/Reset your invite link\?/)).toBeNull();
		expect(minted).toBe(1);
	});

	it('copies the link where nothing can share', async () => {
		const write = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
		Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
		render(InviteCard);
		await screen.findByRole('img', { name: 'QR code for your invite link' });
		await fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
		await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy());
		expect(write).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/spoorsny\.app\/f#t=tok1x+$/));
	});

	it('shares with the browser when it can, and a cancelled share is no error', async () => {
		const share = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' }));
		Object.defineProperty(navigator, 'share', { value: share, configurable: true });
		render(InviteCard);
		await screen.findByRole('img', { name: 'QR code for your invite link' });
		await fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
		await waitFor(() => expect(share).toHaveBeenCalled());
		expect(share.mock.calls[0][0].text).toMatch(/^Add me on Spoorsny: https:\/\/spoorsny\.app\/f#t=/);
		expect(screen.queryByRole('alert')).toBeNull();
		Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
	});

	it('says it needs signal when the link cannot be made', async () => {
		online = false;
		render(InviteCard);
		expect(await screen.findByText('Your invite link needs signal.')).toBeTruthy();
		expect(screen.queryByRole('img')).toBeNull();
	});

	it('resetOfflineBeforeDeleteKeepsTheOldLinkAndSaysSo', async () => {
		render(InviteCard);
		const before = (await screen.findByRole('img', { name: 'QR code for your invite link' })).innerHTML;
		deleteAnswer = () => { throw new TypeError('offline'); };
		await fireEvent.click(screen.getByRole('button', { name: 'Reset link' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
		expect((await screen.findByRole('alert')).textContent).toBe('Your invite link needs signal.');
		expect(screen.getByRole('img', { name: 'QR code for your invite link' }).innerHTML).toBe(before);
	});

	it('resetThatDeletesButCannotMakeANewLinkShowsNoDeadQr', async () => {
		render(InviteCard);
		await screen.findByRole('img', { name: 'QR code for your invite link' });
		failPost = true;
		await fireEvent.click(screen.getByRole('button', { name: 'Reset link' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
		expect((await screen.findByRole('alert')).textContent).toBe('Your invite link needs signal.');
		expect(screen.queryByRole('img')).toBeNull();
		expect(localStorage.getItem('spoorsny.myInvite:u1')).toBeNull();
	});
});
