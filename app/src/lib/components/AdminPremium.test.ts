import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSession, restoreSession, type StoredSession } from '$lib/account/session';
import type { components } from '$lib/api/schema';
import AdminPremium from './AdminPremium.svelte';

type AdminAccount = components['schemas']['AdminAccount'];
type Grant = components['schemas']['Grant'];
type TesterCode = components['schemas']['TesterCode'];

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const free = { premium: false, until: null, state: null, plan: null, source: null, willRenew: false, trial: false, graceEndsAt: null, paid: false };

let account: AdminAccount | null;
let codes: TesterCode[];
let calls: { line: string; body: any }[];
let refuse: number | null;
let copiedText: string[];

function start() {
	const s: StoredSession = {
		accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r',
		user: { id: 'u1', displayName: 'Admin', initials: 'A', role: 'ADMIN' }
	};
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const url = new URL(req.url);
		const text = await req.text();
		const body = text ? JSON.parse(text) : null;
		calls.push({ line: `${req.method} ${url.pathname}${url.search}`, body });
		if (refuse) return json({ detail: refuse === 403 ? 'Not allowed' : 'Not now.' }, refuse);
		if (url.pathname === '/api/v1/admin/premium/accounts/look-up' && req.method === 'POST') {
			return account && body.email === account.email
				? json(account) : json({ detail: "There's no account with that address." }, 404);
		}
		if (url.pathname === '/api/v1/admin/premium/grants' && req.method === 'POST') {
			const g: Grant = { id: `g${account!.grants.length + 1}`, reason: body.reason, endsAt: body.endsAt, note: body.note, createdAt: '2026-12-24T10:00:00Z', revokedAt: null };
			account = { ...account!, grants: [g, ...account!.grants], entitlement: { ...free, premium: true, until: body.endsAt } };
			return json(g, 201);
		}
		const grant = url.pathname.match(/^\/api\/v1\/admin\/premium\/grants\/([^/]+)$/);
		if (grant && req.method === 'DELETE') {
			account = { ...account!, grants: account!.grants.map((g) => (g.id === grant[1] ? { ...g, revokedAt: '2026-12-24T11:00:00Z' } : g)), entitlement: free };
			return new Response(null, { status: 204 });
		}
		if (url.pathname === '/api/v1/admin/premium/tester-codes' && req.method === 'GET') return json(codes);
		if (url.pathname === '/api/v1/admin/premium/tester-codes' && req.method === 'POST') {
			const made: TesterCode = { code: 'ZYXWVUTSRQ', label: body.label, maxUses: body.maxUses, used: 0, expiresAt: body.expiresAt, grantEndsAt: body.grantEndsAt };
			codes = [made, ...codes];
			return json(made, 201);
		}
		const code = url.pathname.match(/^\/api\/v1\/admin\/premium\/tester-codes\/([^/]+)$/);
		if (code && req.method === 'DELETE') {
			codes = codes.map((c) => (c.code === code[1] ? { ...c, expiresAt: '2026-12-01T11:00:00Z' } : c));
			return new Response(null, { status: 204 });
		}
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

async function find(email: string) {
	await fireEvent.input(screen.getByLabelText('Email'), { target: { value: email } });
	await fireEvent.click(screen.getByRole('button', { name: 'Find' }));
}

beforeEach(() => {
	account = {
		id: 'p1', displayName: 'Sam van Wyk', email: 'sam@example.com', foundingTester: true, trialUsedAt: '2026-12-01T08:00:00Z',
		mode: 'TESTERS',
		entitlement: { premium: true, until: '2027-12-01T08:00:00Z', state: 'ACTIVE', plan: 'YEARLY', source: 'PLAY', willRenew: true, trial: false, graceEndsAt: null, paid: true },
		subscriptions: [
			{ source: 'PLAY', plan: 'YEARLY', state: 'ACTIVE', periodEnd: '2027-12-01T08:00:00Z', willRenew: true, sandbox: true, duplicate: true, referenceEnd: 'abc123' },
			{ source: 'WEB', plan: 'MONTHLY', state: 'EXPIRED', periodEnd: '2026-11-01T08:00:00Z', willRenew: false, sandbox: false, duplicate: false, referenceEnd: 'zz9999' }
		],
		grants: [
			{ id: 'g1', reason: 'TESTER', endsAt: '2099-02-28T21:59:59Z', note: 'Tester code ABCDEFGHJK (Mountain Club)', createdAt: '2026-12-02T08:00:00Z', revokedAt: null },
			{ id: 'g0', reason: 'SUPPORT', endsAt: null, note: '', createdAt: '2026-11-02T08:00:00Z', revokedAt: '2026-11-20T08:00:00Z' }
		]
	};
	codes = [{ code: 'ABCDEFGHJK', label: 'Mountain Club', maxUses: 25, used: 3, expiresAt: '2099-01-24T21:59:59Z', grantEndsAt: '2099-02-28T21:59:59Z' }];
	calls = [];
	refuse = null;
	copiedText = [];
	Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { copiedText.push(t); } } });
	start();
});
afterEach(() => { vi.restoreAllMocks(); configureSession({ baseUrl: null }); });

describe('Premium for an account', () => {
	it("shows a found account's standing, subscriptions and grants", async () => {
		render(AdminPremium);
		await find('sam@example.com');
		const found = await screen.findByRole('group', { name: 'Account' });
		expect(within(found).getByText('Sam van Wyk')).toBeTruthy();
		expect(within(found).getByText('Premium until 1 Dec 2027')).toBeTruthy();
		expect(within(found).getByText('Closed tester')).toBeTruthy();
		expect(within(found).getByText('Free week used on 1 Dec 2026')).toBeTruthy();
		const subs = within(within(found).getByRole('list', { name: 'Subscriptions' })).getAllByRole('listitem');
		expect(subs).toHaveLength(2);
		expect(subs[0].textContent).toContain('Google Play · Yearly · Active · renews 1 Dec 2027');
		expect(subs[0].textContent).toContain('Reference ends abc123 · test purchase · duplicate');
		expect(subs[1].textContent).toContain('Website · Monthly · Ended · to 1 Nov 2026');
		expect(subs[1].textContent).not.toContain('test purchase');
		const grants = within(within(found).getByRole('list', { name: 'Premium given by hand' })).getAllByRole('listitem');
		expect(grants[0].textContent).toContain('Tester · until 28 Feb 2099');
		expect(grants[0].textContent).toContain('Tester code ABCDEFGHJK (Mountain Club)');
		expect(within(grants[0]).getByRole('button', { name: 'End it' })).toBeTruthy();
		expect(grants[1].textContent).toContain('Support · ended 20 Nov 2026');
		expect(within(grants[1]).queryByRole('button', { name: 'End it' })).toBeNull();
		expect(calls).toContainEqual({ line: 'POST /api/v1/admin/premium/accounts/look-up', body: { email: 'sam@example.com' } });
		expect(calls.some((c) => c.line.includes('sam'))).toBe(false);
	});

	it('says when the server has Premium switched off', async () => {
		account = { ...account!, mode: 'OFF', entitlement: free };
		render(AdminPremium);
		await find('sam@example.com');
		expect(await screen.findByText('Not Premium')).toBeTruthy();
		expect(screen.getByText('Premium is switched off on the server, so nothing here counts yet.')).toBeTruthy();
	});

	it('says when there is no account with that address', async () => {
		render(AdminPremium);
		await find('nobody@example.com');
		expect(await screen.findByText("There's no account with that address.")).toBeTruthy();
		expect(screen.queryByRole('group', { name: 'Account' })).toBeNull();
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('giving asks first, then shows the new grant', async () => {
		account = { ...account!, grants: [], subscriptions: [], entitlement: free };
		render(AdminPremium);
		await find('sam@example.com');
		await screen.findByText('Not Premium');
		await fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'OWNER' } });
		await fireEvent.input(screen.getByLabelText('Ends on (leave empty for no end)'), { target: { value: '2099-03-01' } });
		await fireEvent.input(screen.getByLabelText('Note'), { target: { value: ' Thanks for the maps ' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Give' }));

		// Nothing is sent until the question is answered.
		expect(screen.getByText('Give Sam van Wyk Premium until 1 Mar 2099?')).toBeTruthy();
		expect(calls.some((c) => c.line.startsWith('POST /api/v1/admin/premium/grants'))).toBe(false);
		await fireEvent.click(screen.getByRole('button', { name: 'Give Premium' }));

		expect(await screen.findByText('Premium until 1 Mar 2099')).toBeTruthy();
		const grants = within(screen.getByRole('list', { name: 'Premium given by hand' })).getAllByRole('listitem');
		expect(grants[0].textContent).toContain('Owner · until 1 Mar 2099');
		expect(grants[0].textContent).toContain('Thanks for the maps');
		// The end of that day in South Africa.
		expect(calls.find((c) => c.line === 'POST /api/v1/admin/premium/grants')!.body)
			.toEqual({ userId: 'p1', reason: 'OWNER', endsAt: '2099-03-01T21:59:59.000Z', note: 'Thanks for the maps' });
	});

	it('giving with no date asks about no end, and Cancel sends nothing', async () => {
		render(AdminPremium);
		await find('sam@example.com');
		await screen.findByRole('group', { name: 'Account' });
		await fireEvent.click(screen.getByRole('button', { name: 'Give' }));
		expect(screen.getByText('Give Sam van Wyk Premium with no end date?')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('button', { name: 'Give Premium' })).toBeNull();
		expect(calls.some((c) => c.line.startsWith('POST /api/v1/admin/premium/grants'))).toBe(false);
	});

	it('ending a grant asks first, then shows it ended', async () => {
		render(AdminPremium);
		await find('sam@example.com');
		await fireEvent.click(await screen.findByRole('button', { name: 'End it' }));
		expect(screen.getByText('End this Premium for Sam van Wyk now?')).toBeTruthy();
		expect(calls.some((c) => c.line.startsWith('DELETE'))).toBe(false);
		await fireEvent.click(screen.getByRole('button', { name: 'End Premium' }));

		expect(await screen.findByText('Not Premium')).toBeTruthy();
		expect(calls.map((c) => c.line)).toContain('DELETE /api/v1/admin/premium/grants/g1');
		expect(screen.queryByRole('button', { name: 'End it' })).toBeNull();
		expect(screen.getByText(/Tester · ended 24 Dec 2026/)).toBeTruthy();
	});

	it('a refused change says why and changes nothing on screen', async () => {
		render(AdminPremium);
		await find('sam@example.com');
		await fireEvent.click(await screen.findByRole('button', { name: 'End it' }));
		refuse = 500;
		await fireEvent.click(screen.getByRole('button', { name: 'End Premium' }));
		expect((await screen.findByRole('alert')).textContent).toBe('Not now.');
		expect(screen.getByText('Premium until 1 Dec 2027')).toBeTruthy();
	});
});

describe('Tester codes', () => {
	it('lists each code with its uses and dates', async () => {
		render(AdminPremium);
		const row = (await screen.findByText('Mountain Club')).closest('li') as HTMLElement;
		expect(within(row).getByText('ABCDEFGHJK')).toBeTruthy();
		expect(within(row).getByText('3 of 25 used · Expires 24 Jan 2099 · Premium until 28 Feb 2099')).toBeTruthy();
	});

	it('says when there are none', async () => {
		codes = [];
		render(AdminPremium);
		expect(await screen.findByText('No tester codes yet.')).toBeTruthy();
	});

	it('a new code appears at the top', async () => {
		render(AdminPremium);
		await screen.findByText('Mountain Club');
		await fireEvent.input(screen.getByLabelText('Label'), { target: { value: 'Trail runners' } });
		await fireEvent.input(screen.getByLabelText('How many people'), { target: { value: '10' } });
		await fireEvent.input(screen.getByLabelText('Expires on'), { target: { value: '2099-01-31' } });
		await fireEvent.input(screen.getByLabelText('Premium until'), { target: { value: '2099-02-28' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Make code' }));

		await screen.findByText('Trail runners');
		const rows = within(screen.getByRole('list', { name: 'Tester codes' })).getAllByRole('listitem');
		expect(rows).toHaveLength(2);
		expect(within(rows[0]).getByText('ZYXWVUTSRQ')).toBeTruthy();
		expect(within(rows[0]).getByText(/0 of 10 used/)).toBeTruthy();
		expect(calls.find((c) => c.line === 'POST /api/v1/admin/premium/tester-codes')!.body)
			.toEqual({ label: 'Trail runners', maxUses: 10, expiresAt: '2099-01-31T21:59:59.000Z', grantEndsAt: '2099-02-28T21:59:59.000Z' });
		expect((screen.getByLabelText('Label') as HTMLInputElement).value).toBe('');
	});

	it('a code with something missing is not sent', async () => {
		render(AdminPremium);
		await screen.findByText('Mountain Club');
		await fireEvent.input(screen.getByLabelText('Label'), { target: { value: 'Trail runners' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Make code' }));
		expect((await screen.findByRole('alert')).textContent).toBe('A code needs a label, how many people it is for, and both dates.');
		expect(calls.some((c) => c.line.startsWith('POST'))).toBe(false);
	});

	it('Copy link writes the tester address to the clipboard', async () => {
		render(AdminPremium);
		await screen.findByText('Mountain Club');
		await fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
		await waitFor(() => expect(copiedText).toEqual(['https://spoorsny.app/t#c=ABCDEFGHJK']));
		expect(await screen.findByText('Link copied.')).toBeTruthy();
	});

	it('with no clipboard, the link is put on screen instead', async () => {
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } });
		render(AdminPremium);
		await screen.findByText('Mountain Club');
		await fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
		expect(await screen.findByText('https://spoorsny.app/t#c=ABCDEFGHJK')).toBeTruthy();
	});

	it('Close asks first, then the code reads as closed and cannot be closed again', async () => {
		render(AdminPremium);
		await screen.findByText('Mountain Club');
		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		expect(calls.some((c) => c.line.startsWith('DELETE'))).toBe(false);
		await fireEvent.click(screen.getByRole('button', { name: 'Close code' }));

		expect(await screen.findByText(/Closed 1 Dec 2026/)).toBeTruthy();
		expect(calls.map((c) => c.line)).toContain('DELETE /api/v1/admin/premium/tester-codes/ABCDEFGHJK');
		expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
		expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
	});

	it('a 403 tells the page, and shows nothing of its own', async () => {
		refuse = 403;
		const ondenied = vi.fn();
		render(AdminPremium, { ondenied });
		await waitFor(() => expect(ondenied).toHaveBeenCalled());
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('a list that will not load says why and offers Try again', async () => {
		refuse = 500;
		render(AdminPremium);
		expect((await screen.findByRole('alert')).textContent).toBe('Not now.');
		refuse = null;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(await screen.findByText('Mountain Club')).toBeTruthy();
		expect(screen.queryByRole('alert')).toBeNull();
	});
});
