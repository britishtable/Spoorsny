import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, type StoredSession } from '$lib/account/session';
import type { components } from '$lib/api/schema';
import Page from './+page.svelte';

type AdminReport = components['schemas']['AdminReport'];
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const report = (id: string, over: Partial<AdminReport> = {}): AdminReport => ({
	id, targetType: 'HIKE', targetId: `t-${id}`, targetUserId: 'p1', targetUserName: 'Sam van Wyk', reporterName: 'Thandi',
	reason: 'SPAM', note: 'selling boots', createdAt: '2026-12-20T10:30:00Z', resolvedAt: null, resolution: null,
	reportsOnTarget: 3, excerpt: 'Great route, buy my boots', photoThumbUrl: null, avatarUrl: null, ...over
});

let open: AdminReport[];
let resolved: AdminReport[];
let calls: string[];
let status: number;
let refuseActions: boolean;
let role: 'USER' | 'ADMIN';
let serverRole: 'USER' | 'ADMIN';

function signIn() {
	const s: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Thandi', initials: 'T', role }
	};
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const url = new URL(req.url);
		calls.push(`${req.method} ${url.pathname}${url.search}`);
		if (url.pathname === '/api/v1/me') return json({ id: 'u1', displayName: 'Thandi', initials: 'T', role: serverRole, defaultHikeVisibility: 'FRIENDS', searchable: false, friendsIntroSeen: true });
		if (url.pathname === '/api/v1/admin/content-reports') {
			if (status !== 200) return json({ detail: 'Forbidden' }, status);
			return json(url.searchParams.get('open') === 'true' ? open : resolved);
		}
		if (url.pathname.startsWith('/api/v1/admin/premium/tester-codes')) {
			if (status === 403) return json({ detail: 'Not allowed' }, 403);
			return json([{ code: 'ABCDEFGHJK', label: 'Mountain Club', maxUses: 25, used: 3, expiresAt: '2027-01-24T21:59:59Z', grantEndsAt: '2027-02-28T21:59:59Z' }]);
		}
		const act = url.pathname.match(/^\/api\/v1\/admin\/content-reports\/([^/]+)\/(hide|dismiss|unhide|remove-picture)$/);
		if (act && req.method === 'POST') {
			if (refuseActions) return json({ detail: 'Not now.' }, 500);
			const r = [...open, ...resolved].find((x) => x.id === act[1])!;
			open = open.filter((x) => x.id !== r.id);
			resolved = resolved.filter((x) => x.id !== r.id);
			if (act[2] === 'unhide') open = [...open, { ...r, resolvedAt: null, resolution: null }];
			else resolved = [...resolved, { ...r, resolvedAt: '2026-12-21T08:00:00Z', resolution: act[2] === 'hide' ? 'HIDDEN' : act[2] === 'remove-picture' ? 'PICTURE_REMOVED' : 'DISMISSED' }];
			return new Response(null, { status: 204 });
		}
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

beforeEach(() => {
	open = [report('a', { createdAt: '2026-12-19T10:30:00Z' }), report('b', { reason: 'LOCATION', targetType: 'USER', note: '', excerpt: '', reportsOnTarget: 1, reporterName: 'Zola' })];
	resolved = [report('c', { resolution: 'HIDDEN', resolvedAt: '2026-12-20T09:00:00Z' }), report('d', { resolution: 'DISMISSED', resolvedAt: '2026-12-20T09:00:00Z', targetUserName: 'Pat' })];
	calls = [];
	status = 200;
	refuseActions = false;
	role = 'ADMIN';
	serverRole = 'ADMIN';
});
afterEach(() => configureSession({ baseUrl: null }));

const notAdmin = "This page is for Spoorsny's admins.";

describe('admin page', () => {
	it('signed out, says it is for admins and asks for nothing', () => {
		configureSession({ baseUrl: 'http://srv' });
		render(Page);
		expect(screen.getByText(notAdmin)).toBeTruthy();
		expect(calls).toEqual([]);
	});

	it('an ordinary user sees the not-an-admin line and no list', async () => {
		role = 'USER';
		serverRole = 'USER';
		signIn();
		render(Page);
		expect(await screen.findByText(notAdmin)).toBeTruthy();
		expect(calls.some((c) => c.includes('admin/content-reports'))).toBe(false);
	});

	it('does not trust a stored ADMIN role: a 403 from the server shows the same line', async () => {
		serverRole = 'USER';
		status = 403;
		signIn();
		render(Page);
		expect(await screen.findByText(notAdmin)).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
	});

	it('an admin whose stored role was USER is let in once the server says ADMIN', async () => {
		role = 'USER';
		signIn();
		render(Page);
		expect(await screen.findByText('Great route, buy my boots')).toBeTruthy();
		expect(screen.queryByText(notAdmin)).toBeNull();
	});

	it('shows a reported photo with its thumbnail, and no picture for anything else', async () => {
		open = [
			report('p', { targetType: 'PHOTO', excerpt: 'The view', photoThumbUrl: 'https://media.test/get/photos/p1/ph1/thumb' }),
			report('h', { createdAt: '2026-12-19T10:30:00Z' })
		];
		signIn();
		render(Page);
		const img = await screen.findByAltText('What was reported') as HTMLImageElement;
		expect(img.src).toBe('https://media.test/get/photos/p1/ph1/thumb');
		const rows = screen.getAllByRole('listitem');
		expect(within(rows[0]).getByText(/^Photo/)).toBeTruthy();
		expect(within(rows[1]).queryByRole('img')).toBeNull();
		expect(within(rows[1]).getByText(/^Hike/)).toBeTruthy();
	});

	it('lists open reports newest first, with who, what, the reason, the note, the excerpt and the count', async () => {
		signIn();
		render(Page);
		await screen.findByText('Great route, buy my boots');
		expect(calls).toContain('GET /api/v1/admin/content-reports?open=true');
		const rows = within(screen.getByRole('list', { name: 'Open reports' })).getAllByRole('listitem');
		expect(rows).toHaveLength(2);
		// b (no createdAt override) is the later one
		expect(within(rows[0]).getByText(/Zola/)).toBeTruthy();
		const a = rows[1];
		expect(within(a).getByText(/Thandi/)).toBeTruthy();
		expect(within(a).getByText(/Sam van Wyk/)).toBeTruthy();
		expect(within(a).getByText('Spam')).toBeTruthy();
		expect(within(a).getByText('selling boots')).toBeTruthy();
		expect(within(a).getByText('Great route, buy my boots')).toBeTruthy();
		expect(within(a).getByText('3 reports on this')).toBeTruthy();
		expect(within(rows[0]).getByText('1 report on this')).toBeTruthy();
		expect(within(rows[0]).getByText("Reveals someone's location")).toBeTruthy();
		expect(a.textContent).toContain('19 Dec 2026');
	});

	it('says when nothing is waiting', async () => {
		open = [];
		signIn();
		render(Page);
		expect(await screen.findByText('No open reports.')).toBeTruthy();
	});

	it('Hide calls its endpoint and the row leaves the open list', async () => {
		signIn();
		render(Page);
		await screen.findByText('Great route, buy my boots');
		const row = screen.getByText('Great route, buy my boots').closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Hide' }));
		await waitFor(() => expect(screen.queryByText('Great route, buy my boots')).toBeNull());
		expect(calls).toContain('POST /api/v1/admin/content-reports/a/hide');
		expect(within(screen.getByRole('list', { name: 'Open reports' })).getAllByRole('listitem')).toHaveLength(1);
	});

	it('Dismiss calls its endpoint and the row leaves the open list', async () => {
		signIn();
		render(Page);
		await screen.findByText('Great route, buy my boots');
		const row = screen.getByText('Great route, buy my boots').closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Dismiss' }));
		await waitFor(() => expect(screen.queryByText('Great route, buy my boots')).toBeNull());
		expect(calls).toContain('POST /api/v1/admin/content-reports/a/dismiss');
	});

	it('a refused Hide keeps the row and says why', async () => {
		signIn();
		render(Page);
		await screen.findByText('Great route, buy my boots');
		refuseActions = true;
		const row = screen.getByText('Great route, buy my boots').closest('li') as HTMLElement;
		await fireEvent.click(within(row).getByRole('button', { name: 'Hide' }));
		expect((await screen.findByRole('alert')).textContent).toBe('Not now.');
		expect(screen.getByText('Great route, buy my boots')).toBeTruthy();
	});

	it('shows resolved reports on request, and Unhide is only for a hidden target', async () => {
		signIn();
		render(Page);
		await screen.findByText('Great route, buy my boots');
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Show resolved' }));
		await waitFor(() => expect(calls).toContain('GET /api/v1/admin/content-reports?open=false'));
		const hidden = (await screen.findByText('Hidden')).closest('li') as HTMLElement;
		expect(within(hidden).getByRole('button', { name: 'Unhide' })).toBeTruthy();
		const dismissed = screen.getByText('Dismissed').closest('li') as HTMLElement;
		expect(within(dismissed).queryByRole('button', { name: 'Unhide' })).toBeNull();
		expect(within(dismissed).queryByRole('button', { name: 'Hide' })).toBeNull();
		await fireEvent.click(within(hidden).getByRole('button', { name: 'Unhide' }));
		await waitFor(() => expect(calls).toContain('POST /api/v1/admin/content-reports/c/unhide'));
		await waitFor(() => expect(screen.queryByText('Hidden')).toBeNull());
	});

	it('a first load that fails says why and offers Try again, with no endless Loading', async () => {
		status = 503;
		signIn();
		render(Page);
		expect(await screen.findByRole('alert')).toBeTruthy();
		expect(screen.queryByText('Loading…')).toBeNull();
		status = 200;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(await screen.findByText('Great route, buy my boots')).toBeTruthy();
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});

	it("shows a reported person's picture and can remove it, which answers the report", async () => {
		open = [report('u', { targetType: 'USER', avatarUrl: 'https://api.test/api/v1/pictures/a1' }), report('h')];
		signIn();
		render(Page);
		expect((await screen.findByAltText("Sam van Wyk's picture") as HTMLImageElement).src).toBe('https://api.test/api/v1/pictures/a1');
		await fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }));
		await waitFor(() => expect(screen.queryByAltText("Sam van Wyk's picture")).toBeNull());
		expect(calls).toContain('POST /api/v1/admin/content-reports/u/remove-picture');
		expect(within(screen.getByRole('list', { name: 'Open reports' })).getAllByRole('listitem')).toHaveLength(1);
		expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull();
	});

	it('a picture taken away is listed as that, with nothing to undo', async () => {
		resolved = [report('u', { targetType: 'USER', avatarUrl: null, resolution: 'PICTURE_REMOVED', resolvedAt: '2026-12-20T09:00:00Z' })];
		signIn();
		render(Page);
		await fireEvent.click(await screen.findByLabelText('Show resolved'));
		const card = await screen.findByText(/^Picture removed/);
		expect(within(card.closest('li')!).queryByRole('button')).toBeNull();
	});

	it('an admin sees the Premium part under the reports', async () => {
		signIn();
		render(Page);
		expect(await screen.findByRole('heading', { name: 'Premium for an account' })).toBeTruthy();
		expect(await screen.findByText('Mountain Club')).toBeTruthy();
		expect(calls).toContain('GET /api/v1/admin/premium/tester-codes');
	});

	it('the Premium part is absent for a non-admin, and nothing of it is asked for', async () => {
		role = 'USER';
		serverRole = 'USER';
		signIn();
		render(Page);
		expect(await screen.findByText(notAdmin)).toBeTruthy();
		expect(screen.queryByRole('heading', { name: 'Premium for an account' })).toBeNull();
		expect(screen.queryByRole('heading', { name: 'Tester codes' })).toBeNull();
		expect(calls.some((c) => c.includes('admin/premium'))).toBe(false);
	});

	it('a 403 on the Premium part alone shows the admins-only line', async () => {
		signIn();
		render(Page);
		await screen.findByText('Mountain Club');
		status = 403;
		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Close code' }));
		expect(await screen.findByText(notAdmin)).toBeTruthy();
		expect(screen.queryByRole('heading', { name: 'Tester codes' })).toBeNull();
	});
});
