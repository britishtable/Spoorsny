import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { configureSession } from '$lib/account/session';
import { replaceAll, setClockForTests } from '$lib/journal/store';
import { syncNow } from '$lib/sync/sync';
import { addRoutes, deleteRoute } from '$lib/library/routes';
import type { Hike } from '$lib/data/types';
import type { StoredSession, TokenStorage } from '$lib/account/session';

const configMock = vi.hoisted(() => ({ url: 'http://srv' as string | null }));
vi.mock('$lib/api/config', () => ({ apiBaseUrl: () => configMock.url }));

const photos = vi.hoisted(() => ({ copy: null as null | (() => Promise<unknown>), set: vi.fn(async (..._: unknown[]) => {}) }));
vi.mock('$lib/photos/prepare', async (real) => {
	const mod = await real<typeof import('$lib/photos/prepare')>();
	return { ...mod, copyToCrop: (file: Blob) => (photos.copy ? photos.copy() : mod.copyToCrop(file)) };
});
vi.mock('$lib/account/avatar', async (real) => {
	const mod = await real<typeof import('$lib/account/avatar')>();
	return { ...mod, setPicture: (...a: unknown[]) => photos.set(...a) };
});

import Page from './+page.svelte';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let meExtra: Record<string, unknown> = {};

function setup() {
	let saved: StoredSession | null = null;
	const storage: TokenStorage = { load: () => saved, save: (s) => { saved = s; }, clear: () => { saved = null; } };
	const paths: string[] = [];
	const resets: string[] = [];
	const deletions: { password: string; removeContributions: boolean }[] = [];
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const p = new URL(req.url).pathname;
		paths.push(p);
		if (p === '/api/v1/auth/password-reset') { resets.push((await req.json()).email); return new Response(null, { status: 204 }); }
		if (p.startsWith('/api/v1/auth/')) {
			return p.endsWith('logout') ? new Response(null, { status: 204 })
				: json({ accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600000).toISOString(), refreshToken: 'r' });
		}
		if (p === '/api/v1/hikes') return json({ hikes: [], next: 0, hasMore: false });
		if (p === '/api/v1/tracks') return json({ tracks: [], next: 0, hasMore: false });
		if (p === '/api/v1/route-notes') return json({ notes: [], next: 0, hasMore: false });
		if (p === '/api/v1/photos') return json({ photos: [], next: 0, hasMore: false });
		if (p === '/api/v1/visits') return json({ visits: [], next: 0, hasMore: false });
		if (p === '/api/v1/me/deletion') {
			const body = await req.json();
			deletions.push(body);
			return body.password === 'a-long-password' ? new Response(null, { status: 204 })
				: json({ detail: "That password isn't right." }, 403);
		}
		if (p === '/api/v1/me/avatar' && req.method === 'DELETE') { meExtra = { avatarUrl: null }; return json({ id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER', ...meExtra }); }
		if (p === '/api/v1/me/email-verification') return new Response(null, { status: 204 });
		return json({ id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER', ...meExtra });
	}) as typeof fetch;
	configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	return { paths, deletions, resets };
}

beforeEach(async () => {
	meExtra = {};
	configMock.url = 'http://srv';
	setClockForTests(null);
	await replaceAll({ hikes: [], routeNotes: [] });
});

/** Said while hikes do not sync. */
const STAY = 'Hikes and routes to follow stay on this device for now';

const pending = (id: string): Hike => ({
	id, routeId: 'r1', title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: null, notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
	startedAt: null, finishedAt: null, updatedAt: '2026-11-18T10:00:00.000Z', deleted: false, owner: null, pending: true
});

async function signInOnPage() {
	await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 't@example.com' } });
	await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
	await screen.findByText('Signed in as Thandi');
}

describe('account page', () => {
	it('opens on the create form when the address asks for it, and on sign in otherwise', async () => {
		setup();
		history.replaceState(null, '', '/account?create');
		try {
			const { unmount } = render(Page);
			expect(await screen.findByRole('heading', { name: 'Create account' })).toBeTruthy();
			expect(screen.getByLabelText('Display name')).toBeTruthy();
			// Read once, then gone: a reload or Back opens on what the hiker chose since.
			expect(location.pathname + location.search).toBe('/account');
			unmount();
		} finally {
			history.replaceState(null, '', '/');
		}
		render(Page);
		expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
		expect(screen.queryByLabelText('Display name')).toBeNull();
	});

	it('shows unavailable copy when no base URL', () => {
		configMock.url = null;
		render(Page);
		expect(screen.getByText(/accounts aren't available in this build yet/i)).toBeTruthy();
		expect(screen.queryByRole('button', { name: /sign in/i })).toBeNull();
	});

	it('sign in form signs in and shows Signed in as', async () => {
		setup();
		render(Page);
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 't@example.com' } });
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
		expect(await screen.findByText('Signed in as Thandi')).toBeTruthy();
		expect(screen.getByText('Hikes stay on this device.')).toBeTruthy();
		expect(screen.getByRole('status').textContent).toBe(STAY);
		expect(screen.queryByText(/Last synced/)).toBeNull();
	});

	it('an unverified account is told what waits for the emailed link, and can ask for it again', async () => {
		meExtra = { verified: false };
		const { paths } = setup();
		render(Page);
		await signInOnPage();
		expect((await screen.findByText(/confirm your email address/i)).textContent).toMatch(/friends, reviews and reports/i);
		await fireEvent.click(screen.getByRole('button', { name: 'Send the link again' }));
		await waitFor(() => expect(paths).toContain('/api/v1/me/email-verification'));
		expect(await screen.findByText(/sent a new link/i)).toBeTruthy();
	});

	it('a verified account sees no verification note', async () => {
		meExtra = { verified: true };
		setup();
		render(Page);
		await signInOnPage();
		expect(screen.queryByText(/confirm your email address/i)).toBeNull();
	});

	it('status line counts waiting hikes with correct plurals', async () => {
		setup();
		await replaceAll({ hikes: [pending('h1')], routeNotes: [] });
		render(Page);
		await signInOnPage();
		expect(screen.getByRole('status').textContent).toBe(`1 hike waiting to sync. ${STAY}`);
		await replaceAll({ hikes: [pending('h1'), pending('h2')], routeNotes: [] });
		await waitFor(() => expect(screen.getByRole('status').textContent).toBe(`2 hikes waiting to sync. ${STAY}`));
	});

	it("status line counts hikes the server refused, and never claims that all is synced", async () => {
		setup();
		const refused = (id: string): Hike => ({ ...pending(id), pending: false, syncError: 'That route does not exist.' });
		await replaceAll({ hikes: [refused('h1')], routeNotes: [] });
		render(Page);
		await signInOnPage();
		await syncNow();
		expect(screen.getByRole('status').textContent).toBe(`1 hike couldn't sync. ${STAY}`);
		await replaceAll({ hikes: [refused('h1'), refused('h2'), pending('h3')], routeNotes: [] });
		await waitFor(() => expect(screen.getByRole('status').textContent)
			.toBe(`2 hikes couldn't sync. 1 hike waiting to sync. ${STAY}`));
		await replaceAll({ hikes: [], routeNotes: [] });
		await waitFor(() => expect(screen.getByRole('status').textContent).toBe(STAY));
	});

	it('status line counts routes to follow waiting to sync beside the hikes', async () => {
		setup();
		const flat = { name: 'Plan', segments: [[[18.4, -33.9, null, null], [18.41, -33.9, null, null]]], marks: [] } as Parameters<typeof addRoutes>[0][0];
		const saved = await addRoutes([flat, flat]);
		await replaceAll({ hikes: [pending('h1')], routeNotes: [] });
		render(Page);
		await signInOnPage();
		expect(screen.getByRole('status').textContent).toBe(`1 hike waiting to sync. 2 routes to follow waiting to sync. ${STAY}`);
		await replaceAll({ hikes: [], routeNotes: [] });
		await deleteRoute(saved[1].id);
		await waitFor(() => expect(screen.getByRole('status').textContent).toBe(`1 route to follow waiting to sync. ${STAY}`));
		await deleteRoute(saved[0].id);
		await waitFor(() => expect(screen.getByRole('status').textContent).toBe(STAY));
	});

	it('does not say when it last synced: hikes were not in it', async () => {
		setup();
		render(Page);
		await signInOnPage();
		await syncNow();
		expect(screen.getByRole('status').textContent).toBe(STAY);
		expect(screen.queryByText(/Last synced/)).toBeNull();
	});

	it('create account validates min 10 chars client-side before calling', async () => {
		const { paths } = setup();
		render(Page);
		await fireEvent.click(screen.getByRole('button', { name: /create account/i }));
		await fireEvent.input(screen.getByLabelText('Display name'), { target: { value: 'Thandi' } });
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 't@example.com' } });
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'short' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
		expect((await screen.findByRole("alert")).textContent).toMatch(/at least 10 characters/i);
		expect(paths).toEqual([]);
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'long-enough-pw' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
		expect(await screen.findByText('Signed in as Thandi')).toBeTruthy();
		expect(paths[0]).toBe('/api/v1/auth/register');
	});

	it('sign out returns to the form', async () => {
		setup();
		render(Page);
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 't@example.com' } });
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
		await waitFor(() => expect(screen.getByLabelText('Email')).toBeTruthy());
	});

	it('links to the privacy policy from the sign-in form and when signed in', async () => {
		setup();
		render(Page);
		expect(screen.getByRole('link', { name: /privacy/i }).getAttribute('href')).toMatch(/\/privacy$/);
		await signInOnPage();
		expect(screen.getByRole('link', { name: /privacy/i }).getAttribute('href')).toMatch(/\/privacy$/);
	});

	it('deletes the account only after a second step with the password, keeping reviews unless asked', async () => {
		const { deletions } = setup();
		render(Page);
		await signInOnPage();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
		expect(deletions).toEqual([]);
		expect(screen.getByText(/can't be undone/i)).toBeTruthy();
		const box = screen.getByLabelText(/also remove my reviews and reports/i) as HTMLInputElement;
		expect(box.checked).toBe(false);
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
		await waitFor(() => expect(screen.getByLabelText('Email')).toBeTruthy());
		expect(deletions).toEqual([{ password: 'a-long-password', removeContributions: false }]);
		expect(screen.getByRole('status').textContent).toMatch(/account has been deleted/i);
		// The form does not keep the deleted account's details.
		expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('');
		expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
	});

	it('sends the choice to remove reviews and reports', async () => {
		const { deletions } = setup();
		render(Page);
		await signInOnPage();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
		await fireEvent.click(screen.getByLabelText(/also remove my reviews and reports/i));
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'a-long-password' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
		await waitFor(() => expect(deletions).toEqual([{ password: 'a-long-password', removeContributions: true }]));
	});

	it('a wrong password keeps the account and says so; cancel goes back', async () => {
		setup();
		render(Page);
		await signInOnPage();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'wrong-password' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
		expect((await screen.findByRole('alert')).textContent).toMatch(/password isn't right/i);
		expect(screen.getByText('Signed in as Thandi')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
		expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
	});

	it('a forgotten password asks for the email, sends it, and says the same whoever asks', async () => {
		const { resets } = setup();
		render(Page);
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: ' t@example.com ' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
		expect(screen.queryByLabelText('Password')).toBeNull();
		// The address typed on the sign-in form is carried over (an email field drops the spaces itself).
		expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('t@example.com');
		await fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
		expect((await screen.findByRole('status')).textContent).toMatch(/if that address has an account/i);
		expect(resets).toEqual(['t@example.com']);
		await fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
		expect(screen.getByLabelText('Password')).toBeTruthy();
	});

	it('signing out after creating an account shows the sign-in form, with its way back in', async () => {
		setup();
		render(Page);
		await fireEvent.click(screen.getByRole('button', { name: /create account/i }));
		await fireEvent.input(screen.getByLabelText('Display name'), { target: { value: 'Thandi' } });
		await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 't@example.com' } });
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'long-enough-pw' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
		expect(await screen.findByRole('button', { name: 'Forgot password?' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
	});

	it('your picture: initials with none, and one can be chosen', async () => {
		setup();
		render(Page);
		await signInOnPage();
		expect(screen.getByRole('heading', { name: 'Your picture' })).toBeTruthy();
		expect(screen.getByText('People who can see your name see your picture.')).toBeTruthy();
		const input = screen.getByLabelText('Choose a picture') as HTMLInputElement;
		expect(input.accept).toBe('image/*');
		expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull();
		await fireEvent.change(input, { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } });
		expect((await screen.findByRole('alert')).textContent).toBe("That file isn't a photo.");
	});

	it('your picture: shown when there is one, and can be removed', async () => {
		meExtra = { avatarUrl: 'https://media.test/me' };
		setup();
		render(Page);
		await signInOnPage();
		await waitFor(() => expect(document.querySelector('img')?.getAttribute('src')).toBe('https://media.test/me'));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
		await waitFor(() => expect(document.querySelector('img')).toBeNull());
		expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull();
	});

	it('your picture: a part of the photo is chosen before anything is sent, and can be adjusted until the page is left', async () => {
		URL.createObjectURL = vi.fn(() => 'blob:x');
		URL.revokeObjectURL = vi.fn();
		const copy = { blob: new Blob(['x'], { type: 'image/jpeg' }), width: 2000, height: 1200 };
		photos.copy = async () => copy;
		photos.set.mockClear();
		setup();
		render(Page);
		await signInOnPage();
		const pick = () => fireEvent.change(screen.getByLabelText('Choose a picture'), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
		await pick();
		await screen.findByRole('group', { name: 'Choose the part to show' });
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Choose a picture')));
		expect(photos.set).not.toHaveBeenCalled();

		await pick();
		await fireEvent.keyDown(await screen.findByRole('application'), { key: 'ArrowRight' });
		photos.set.mockRejectedValueOnce(new Error('no'));
		await fireEvent.click(screen.getByRole('button', { name: 'Use this part' }));
		expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong. Try again.');
		// What was chosen is still there to send again.
		photos.set.mockImplementationOnce(async () => { const { learnPicture } = await import('$lib/account/session'); learnPicture('u1', { avatarUrl: 'https://media.test/me' }); });
		await fireEvent.click(screen.getByRole('button', { name: 'Use this part' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Adjust' }));
		expect(photos.set).toHaveBeenLastCalledWith(copy, { x: 340, y: 0, side: 1200 });
		await fireEvent.click(await screen.findByRole('button', { name: 'Use this part' }));
		expect(photos.set).toHaveBeenCalledTimes(3);
		expect(photos.set).toHaveBeenLastCalledWith(copy, { x: 340, y: 0, side: 1200 });
		photos.copy = null;
	});

	it('your picture: with no signal, says so', async () => {
		setup();
		render(Page);
		await signInOnPage();
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		await fireEvent.change(screen.getByLabelText('Choose a picture'), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
		expect((await screen.findByRole('alert')).textContent).toBe('Your picture needs signal.');
		vi.restoreAllMocks();
	});
});
