import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { configureSession, restoreSession, type StoredSession, type TokenStorage } from '$lib/account/session';
import type { Overview, Person } from '$lib/friends/friends';
import type { FriendHike } from '$lib/friends/hikes';
import type { AcceptedRequest, HikeAnswers, HikeNews } from '$lib/friends/news';

import Page from './+page.svelte';

const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const person = (id: string, displayName: string, relation: Person['relation'], mutualFriends = 0): Person =>
	({ id, displayName, initials: displayName.slice(0, 1), mutualFriends, relation });

interface Server {
	overview: Overview;
	me: { searchable: boolean; friendsIntroSeen: boolean; avatarUrl?: string };
	search: Person[];
	online: boolean;
	/** When set, every call is answered with this status and no body. */
	down?: number;
	searches: string[];
	calls: string[];
	posted: unknown[];
	/** The pages of friends' hikes, in order; and how the list endpoint answers when not 200. */
	hikePages: FriendHike[][];
	hikesStatus?: { status: number; detail: string };
	news?: HikeNews[];
	answers?: HikeAnswers[];
	accepted?: AcceptedRequest[];
}
let server: Server;

function signIn() {
	const saved: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
	const storage: TokenStorage = { load: () => saved, save: () => {}, clear: () => {} };
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		if (!server.online) throw new TypeError('offline');
		const url = new URL(req.url);
		const p = url.pathname;
		server.calls.push(`${req.method} ${p}`);
		if (server.down) return new Response(null, { status: server.down });
		if (p === '/api/v1/me') {
			if (req.method === 'PATCH') server.me = { ...server.me, ...(await req.json()) };
			return json({ ...user, role: 'USER', defaultHikeVisibility: 'FRIENDS', ...server.me });
		}
		if (p === '/api/v1/friends/invites' && req.method === 'POST') return json({ token: 'T'.repeat(43), expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() });
		if (p === '/api/v1/friends') return json(server.overview);
		if (p === '/api/v1/activity/hikes') return json(server.news ?? []);
		if (p === '/api/v1/activity/friends') return json({ answers: server.answers ?? [], accepted: server.accepted ?? [] });
		if (p === '/api/v1/friends/hikes') {
			if (server.hikesStatus) return json({ detail: server.hikesStatus.detail }, server.hikesStatus.status);
			const at = Number(url.searchParams.get('before') ?? 0);
			return json({ hikes: server.hikePages[at] ?? [], next: at + 1 < server.hikePages.length ? String(at + 1) : null });
		}
		if (p === '/api/v1/people/search') { server.searches.push(url.searchParams.get('q') ?? ''); return json(server.search); }
		const block = p.match(/^\/api\/v1\/blocks\/([^/]+)$/);
		if (block && req.method === 'PUT') {
			const gone = (x: Person) => x.id !== block[1];
			server.overview = { friends: server.overview.friends.filter(gone), incoming: server.overview.incoming.filter((x) => gone(x.person)), outgoing: server.overview.outgoing.filter((x) => gone(x.person)) };
			server.search = server.search.filter(gone);
			return new Response(null, { status: 204 });
		}
		if (p === '/api/v1/content-reports') { server.posted.push(await req.json()); return new Response(null, { status: 204 }); }
		const accept = p.match(/^\/api\/v1\/friends\/requests\/([^/]+)\/accept$/);
		if (accept) {
			const r = server.overview.incoming.find((x) => x.id === accept[1])!;
			server.overview = { ...server.overview, incoming: server.overview.incoming.filter((x) => x !== r), friends: [...server.overview.friends, { ...r.person, relation: 'FRIEND' }] };
			return new Response(null, { status: 204 });
		}
		const decline = p.match(/^\/api\/v1\/friends\/requests\/([^/]+)\/decline$/);
		if (decline) {
			server.overview = { ...server.overview, incoming: server.overview.incoming.filter((x) => x.id !== decline[1]) };
			return new Response(null, { status: 204 });
		}
		if (p === '/api/v1/friends/requests' && req.method === 'POST') {
			const body = await req.json();
			const sent = { ...(server.search.find((x) => x.id === body.userId) as Person), relation: 'REQUEST_SENT' as const };
			server.overview = { ...server.overview, outgoing: [...server.overview.outgoing, { id: 'o1', person: { ...sent, mutualFriends: 0 }, sentAt: '2026-12-21T10:00:00Z' }] };
			return json(sent);
		}
		const cancel = p.match(/^\/api\/v1\/friends\/requests\/([^/]+)$/);
		if (cancel && req.method === 'DELETE') {
			server.overview = { ...server.overview, outgoing: server.overview.outgoing.filter((x) => x.id !== cancel[1]) };
			return new Response(null, { status: 204 });
		}
		const remove = p.match(/^\/api\/v1\/friends\/([^/]+)$/);
		if (remove && req.method === 'DELETE') {
			server.overview = { ...server.overview, friends: server.overview.friends.filter((x) => x.id !== remove[1]) };
			return new Response(null, { status: 204 });
		}
		return new Response(null, { status: 404 });
	}) as typeof fetch;
	configureSession({ storage, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}

const request = (id: string, p: Person) => ({ id, person: p, sentAt: '2026-12-21T10:00:00Z' });

beforeEach(() => {
	server = {
		overview: { friends: [], incoming: [], outgoing: [] },
		me: { searchable: false, friendsIntroSeen: true },
		search: [], online: true, searches: [], calls: [], posted: [], hikePages: []
	};
	// The tests of what was the whole page read it under its tab.
	history.replaceState(null, '', '/friends?tab=people');
});
afterEach(() => { vi.useRealTimers(); configureSession({ baseUrl: null }); history.replaceState(null, '', '/'); });

const sam = person('p1', 'Sam van Wyk', 'FRIEND');
const hike = (id: string, title: string, over: Partial<FriendHike> = {}): FriendHike => ({
	id, person: sam, title, routeId: null, date: '2026-07-14', distanceM: 12400, ascentM: 860, durationS: 15000,
	photoCount: 0, firstPhotos: [], ...over
});
const tabNamed = (name: string | RegExp) => screen.findByRole('tab', { name });

async function typeSearch(value: string) {
	await fireEvent.input(screen.getByRole('searchbox', { name: 'Search by name' }), { target: { value } });
}

describe('Friends page', () => {
	it('welcomes signed-out visitors with what friends are for', () => {
		configureSession({ baseUrl: 'http://srv' });
		render(Page);
		expect(screen.getByRole('heading', { name: 'Hike with friends' })).toBeTruthy();
		expect(screen.queryByText("Sign in to see your friends' hikes.")).toBeNull();
		expect(screen.queryByRole('link', { name: 'Your profile' })).toBeNull();
		const link = screen.getByRole('link', { name: 'Sign in' });
		expect(link.getAttribute('href')).toMatch(/\/account$/);
		expect(link.classList.contains('ks-btn-primary')).toBe(true);
		expect(document.querySelectorAll('.ks-btn-primary')).toHaveLength(1);
		expect(screen.queryByRole('searchbox')).toBeNull();
	});

	it("shows the hiker's own picture beside the heading, leading to their profile", async () => {
		server.me.avatarUrl = 'https://pictures.test/me.jpg';
		signIn();
		render(Page);
		const link = screen.getByRole('link', { name: 'Your profile' });
		expect(link.getAttribute('href')).toBe('/profile');
		// Initials until the link to the picture has come.
		expect(link.textContent?.trim()).toBe('T');
		await waitFor(() => expect(link.querySelector('img')?.getAttribute('src')).toBe('https://pictures.test/me.jpg'));
		expect(screen.queryByRole('heading', { name: 'Hike with friends' })).toBeNull();
	});

	it('shows the intro only to someone who has not seen it, and then the page itself', async () => {
		server.me.friendsIntroSeen = false;
		signIn();
		render(Page);
		expect(await screen.findByRole('heading', { name: 'Can people find you by name?' })).toBeTruthy();
		expect(screen.queryByRole('searchbox')).toBeNull();
		await fireEvent.click(screen.getByRole('switch', { name: 'Let people find me by name' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
		expect(await screen.findByRole('searchbox', { name: 'Search by name' })).toBeTruthy();
		expect(screen.queryByRole('heading', { name: 'Can people find you by name?' })).toBeNull();
		expect(server.me).toEqual({ searchable: true, friendsIntroSeen: true });
	});

	it('does not show the intro to someone who has seen it', async () => {
		signIn();
		render(Page);
		expect(await screen.findByRole('searchbox', { name: 'Search by name' })).toBeTruthy();
		expect(screen.queryByRole('heading', { name: 'Can people find you by name?' })).toBeNull();
	});

	it('searches once, 300 ms after the last keystroke, and not under 3 characters', async () => {
		signIn();
		server.search = [person('p1', 'Sam Dlamini', 'NONE')];
		render(Page);
		await screen.findByRole('searchbox');
		vi.useFakeTimers();
		await typeSearch('sa');
		await vi.advanceTimersByTimeAsync(1000);
		expect(server.searches).toEqual([]);
		await typeSearch('sam');
		await vi.advanceTimersByTimeAsync(200);
		await typeSearch('sam ');
		await vi.advanceTimersByTimeAsync(299);
		expect(server.searches).toEqual([]);
		await vi.advanceTimersByTimeAsync(1);
		expect(server.searches).toEqual(['sam']);
		vi.useRealTimers();
		expect(await screen.findByText('Sam Dlamini')).toBeTruthy();
	});

	it('clears the results when the query goes back under 3 characters', async () => {
		signIn();
		server.search = [person('p1', 'Sam Dlamini', 'NONE')];
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('sam');
		await screen.findByText('Sam Dlamini');
		await typeSearch('sa');
		await waitFor(() => expect(screen.queryByText('Sam Dlamini')).toBeNull());
	});

	it('shows each relation its own button', async () => {
		signIn();
		server.overview = { friends: [], incoming: [request('r1', person('p3', 'Zola Nkosi', 'REQUEST_RECEIVED'))], outgoing: [request('o2', person('p2', 'Pat Sent', 'REQUEST_SENT'))] };
		server.search = [person('p1', 'Sam None', 'NONE', 3), person('p2', 'Pat Sent', 'REQUEST_SENT'), person('p3', 'Zola Nkosi', 'REQUEST_RECEIVED')];
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('abc');
		const found = await screen.findByRole('list', { name: 'Search results' });
		const row = (name: string) => within(found).getByText(name).closest('li') as HTMLElement;
		expect(within(row('Sam None')).getByRole('button', { name: 'Add friend' })).toBeTruthy();
		expect(within(row('Sam None')).getByText('3 friends in common')).toBeTruthy();
		expect((within(row('Pat Sent')).getByRole('button', { name: 'Request sent' }) as HTMLButtonElement).disabled).toBe(true);
		expect(within(row('Zola Nkosi')).getByRole('button', { name: 'Accept' })).toBeTruthy();
	});

	it('Add friend sends the request and the row says so', async () => {
		signIn();
		server.search = [person('p1', 'Sam None', 'NONE')];
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('sam');
		await fireEvent.click(await screen.findByRole('button', { name: 'Add friend' }));
		await waitFor(() => expect((screen.getAllByRole('button', { name: 'Request sent' })[0] as HTMLButtonElement).disabled).toBe(true));
		expect(screen.getByRole('heading', { name: 'Waiting for an answer' })).toBeTruthy();
	});

	it('says what to do when nobody is found', async () => {
		signIn();
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('nobody');
		expect(await screen.findByText('Nobody by that name. They may not have switched search on: send them your invite link instead.')).toBeTruthy();
	});

	it('Accept moves a person from Requests to Your friends', async () => {
		signIn();
		server.overview = { friends: [], incoming: [request('r1', person('p3', 'Zola Nkosi', 'REQUEST_RECEIVED'))], outgoing: [] };
		render(Page);
		const requests = (await screen.findByRole('heading', { name: 'Requests' })).parentElement as HTMLElement;
		expect(within(requests).getByText('Zola Nkosi')).toBeTruthy();
		expect(screen.getByText('No friends yet.')).toBeTruthy();
		expect(within(requests).getByRole('button', { name: 'Decline' })).toBeTruthy();
		await fireEvent.click(within(requests).getByRole('button', { name: 'Accept' }));
		await waitFor(() => expect(screen.queryByRole('heading', { name: 'Requests' })).toBeNull());
		const friends = screen.getByRole('heading', { name: 'Your friends' }).parentElement as HTMLElement;
		expect(within(friends).getByText('Zola Nkosi')).toBeTruthy();
		expect(screen.queryByText('No friends yet.')).toBeNull();
	});

	it('hides Requests when there are none, and lists friends by name', async () => {
		signIn();
		server.overview = { friends: [person('p2', 'Zed', 'FRIEND'), person('p1', 'Abe', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await screen.findByText('Abe');
		expect(screen.queryByRole('heading', { name: 'Requests' })).toBeNull();
		const names = screen.getAllByRole('listitem').map((li) => li.querySelector('.name')?.textContent);
		expect(names).toEqual(['Abe', 'Zed']);
	});

	it('Cancel takes back a request that is waiting', async () => {
		signIn();
		server.overview = { friends: [], incoming: [], outgoing: [request('o1', person('p9', 'Pat Sent', 'REQUEST_SENT'))] };
		render(Page);
		await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(screen.queryByRole('heading', { name: 'Waiting for an answer' })).toBeNull());
	});

	it('removes a friend from the "…" menu, after asking', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await fireEvent.click(await screen.findByRole('button', { name: 'More about Sam' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Remove friend' }));
		expect(screen.getByText("Remove Sam from your friends? They won't be told.")).toBeTruthy();
		expect(server.calls.filter((c) => c.startsWith('DELETE'))).toEqual([]);
		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
		await waitFor(() => expect(screen.getByText('No friends yet.')).toBeTruthy());
		expect(server.calls).toContain('DELETE /api/v1/friends/p1');
	});

	it('the menu closes on Escape and keeps the friend', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		const more = await screen.findByRole('button', { name: 'More about Sam' });
		await fireEvent.click(more);
		expect(more.getAttribute('aria-expanded')).toBe('true');
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
		expect(screen.queryByRole('menu')).toBeNull();
		expect(more.getAttribute('aria-expanded')).toBe('false');
	});

	it('shows what a refused write says', async () => {
		signIn();
		server.search = [person('p1', 'Sam None', 'NONE')];
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('sam');
		const add = await screen.findByRole('button', { name: 'Add friend' });
		server.online = false;
		await fireEvent.click(add);
		expect((await screen.findByRole('alert')).textContent).toBe("Can't reach Spoorsny right now. Check your signal and try again.");
	});

	it('with no signal, shows what it last knew, and says so', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		const { refreshFriends } = await import('$lib/friends/friends');
		render(Page);
		await screen.findByText('Sam');
		expect(screen.queryByText('Showing what we last knew. Friends need signal.')).toBeNull();
		server.online = false;
		await refreshFriends();
		expect(await screen.findByText('Showing what we last knew. Friends need signal.')).toBeTruthy();
		expect(screen.getByText('Sam')).toBeTruthy();
		server.online = true;
		await refreshFriends();
		await waitFor(() => expect(screen.queryByText('Showing what we last knew. Friends need signal.')).toBeNull());
	});

	it('a server that answers with errors leaves no endless Loading, and says friends need signal', async () => {
		server.down = 503;
		signIn();
		render(Page);
		expect(await screen.findByText('Friends need signal.')).toBeTruthy();
		await waitFor(() => expect(server.calls).toEqual(expect.arrayContaining(['GET /api/v1/me', 'GET /api/v1/friends'])));
		expect(screen.queryByText('Loading…')).toBeNull();
	});

	it('a search result asked before, then cancelled, offers Add friend again', async () => {
		signIn();
		server.overview = { friends: [], incoming: [], outgoing: [request('o1', person('p1', 'Sam Sent', 'REQUEST_SENT'))] };
		server.search = [person('p1', 'Sam Sent', 'REQUEST_SENT')];
		render(Page);
		await screen.findByRole('heading', { name: 'Waiting for an answer' });
		await typeSearch('sam');
		const found = await screen.findByRole('list', { name: 'Search results' });
		expect(within(found).getByRole('button', { name: 'Request sent' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(screen.queryByRole('heading', { name: 'Waiting for an answer' })).toBeNull());
		expect(within(found).getByRole('button', { name: 'Add friend' })).toBeTruthy();
	});

	it('after Remove, focus goes to the heading of the list it was in', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await fireEvent.click(await screen.findByRole('button', { name: 'More about Sam' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Remove friend' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
		await waitFor(() => expect(screen.getByText('No friends yet.')).toBeTruthy());
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Your friends' })));
	});
});

describe('Friends page: block and report', () => {
	const blockQuestion = "Block Sam? You'll stop being friends. Neither of you can find the other, and you stop seeing their reviews. What each of you said on the other's hikes is removed for good. They won't be told.";

	async function openMenu(name: string, item: string) {
		await fireEvent.click(await screen.findByRole('button', { name: `More about ${name}` }));
		await fireEvent.click(screen.getByRole('menuitem', { name: item }));
	}

	it('every kind of person row has Block and Report in its menu', async () => {
		signIn();
		server.overview = {
			friends: [person('p1', 'Sam', 'FRIEND')],
			incoming: [request('r1', person('p3', 'Zola', 'REQUEST_RECEIVED'))],
			outgoing: []
		};
		server.search = [person('p5', 'Pat None', 'NONE')];
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('pat');
		for (const name of ['Sam', 'Zola', 'Pat None']) {
			await fireEvent.click(await screen.findByRole('button', { name: `More about ${name}` }));
			expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(name === 'Sam' ? ['Remove friend', 'Block', 'Report'] : ['Block', 'Report']);
			await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
		}
	});

	it('Block asks first, and then the person is gone from every list', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Block');
		const ask = screen.getByRole('group', { name: 'Block Sam' });
		expect(within(ask).getByText(blockQuestion)).toBeTruthy();
		expect(server.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
		await fireEvent.click(within(ask).getByRole('button', { name: 'Block' }));
		await waitFor(() => expect(screen.getByText('No friends yet.')).toBeTruthy());
		expect(server.calls).toContain('PUT /api/v1/blocks/p1');
		expect(screen.queryByText('Sam')).toBeNull();
	});

	it('Cancel leaves the person as they were', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Block');
		await fireEvent.click(within(screen.getByRole('group', { name: 'Block Sam' })).getByRole('button', { name: 'Cancel' }));
		expect(screen.queryByRole('group', { name: 'Block Sam' })).toBeNull();
		expect(screen.getByText('Sam')).toBeTruthy();
		expect(server.calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
	});

	it('blocking someone who asked to be your friend removes the request', async () => {
		signIn();
		server.overview = { friends: [], incoming: [request('r1', person('p3', 'Sam', 'REQUEST_RECEIVED'))], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Block');
		await fireEvent.click(within(screen.getByRole('group', { name: 'Block Sam' })).getByRole('button', { name: 'Block' }));
		await waitFor(() => expect(screen.queryByRole('heading', { name: 'Requests' })).toBeNull());
		expect(screen.queryByText('Sam')).toBeNull();
	});

	it('blocking a search result takes them out of the results', async () => {
		signIn();
		server.search = [person('p1', 'Sam', 'NONE'), person('p2', 'Samira', 'NONE')];
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('sam');
		await openMenu('Sam', 'Block');
		await fireEvent.click(within(screen.getByRole('group', { name: 'Block Sam' })).getByRole('button', { name: 'Block' }));
		await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
		expect(screen.getByText('Samira')).toBeTruthy();
	});

	it('a refused block says why and leaves the person where they were', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Block');
		server.online = false;
		await fireEvent.click(within(screen.getByRole('group', { name: 'Block Sam' })).getByRole('button', { name: 'Block' }));
		expect((await screen.findByRole('alert')).textContent).toBe("Can't reach Spoorsny right now. Check your signal and try again.");
		expect(screen.getByText('Sam')).toBeTruthy();
	});

	it('Report opens the dialog with the person\u2019s name, offering to block them too', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Report');
		expect(await screen.findByRole('heading', { name: 'Report Sam' })).toBeTruthy();
		expect(screen.getByRole('checkbox', { name: 'Also block this person' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('radio', { name: 'Abuse or harassment' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
		await screen.findByText("Thanks. We'll look at this. They won't be told who reported it.");
		expect(server.posted).toEqual([{ targetType: 'USER', targetId: 'p1', reason: 'ABUSE' }]);
		expect(screen.getByText('Sam')).toBeTruthy();
	});

	it('reporting and blocking together takes them off the page', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Report');
		await fireEvent.click(await screen.findByRole('checkbox', { name: 'Also block this person' }));
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
		await screen.findByText(/Thanks/);
		await waitFor(() => expect(server.calls).toContain('PUT /api/v1/blocks/p1'));
		await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
		await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
	});

	it('after Block, focus goes to the heading of the list the person was in', async () => {
		signIn();
		server.search = [person('p1', 'Sam', 'NONE'), person('p2', 'Samira', 'NONE')];
		render(Page);
		await screen.findByRole('searchbox');
		await typeSearch('sam');
		await openMenu('Sam', 'Block');
		await fireEvent.click(within(screen.getByRole('group', { name: 'Block Sam' })).getByRole('button', { name: 'Block' }));
		await waitFor(() => expect(screen.queryByText('Sam')).toBeNull());
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Find people' })));
	});

	it('opening a report puts away a question that was waiting', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Block');
		expect(screen.getByRole('group', { name: 'Block Sam' })).toBeTruthy();
		await openMenu('Sam', 'Report');
		await screen.findByRole('heading', { name: 'Report Sam' });
		expect(screen.queryByRole('group', { name: 'Block Sam' })).toBeNull();
	});

	it('closing the dialog puts focus back on the control that opened it', async () => {
		signIn();
		server.overview = { friends: [person('p1', 'Sam', 'FRIEND')], incoming: [], outgoing: [] };
		render(Page);
		await openMenu('Sam', 'Report');
		await screen.findByRole('heading', { name: 'Report Sam' });
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More about Sam' }));
	});
});

describe('Friends page: the tabs', () => {
	beforeEach(() => history.replaceState(null, '', '/friends'));

	it('with a friend and nobody waiting, Hikes opens, and lists their hikes', async () => {
		server.overview.friends = [sam];
		server.hikePages = [[hike('h1', 'Sunday loop'), hike('h2', 'Kasteelspoort')]];
		signIn();
		render(Page);
		expect((await tabNamed('Hikes')).getAttribute('aria-selected')).toBe('true');
		expect((await tabNamed('People')).getAttribute('aria-selected')).toBe('false');
		expect(await screen.findByText('Sunday loop')).toBeTruthy();
		expect(screen.getByText('Kasteelspoort')).toBeTruthy();
		const panel = screen.getByRole('tabpanel');
		expect(panel.getAttribute('aria-labelledby')).toBe((await tabNamed('Hikes')).id);
		expect((await tabNamed('Hikes')).getAttribute('aria-controls')).toBe(panel.id);
		expect(screen.queryByRole('searchbox')).toBeNull();
		expect(screen.getAllByRole('link').map((a) => a.getAttribute('href')).filter((to) => !to?.startsWith('/profile'))).toEqual(['/friends/hike?id=h1', '/friends/hike?id=h2']);
	});

	it('with no friends, People opens', async () => {
		signIn();
		render(Page);
		expect((await tabNamed('People')).getAttribute('aria-selected')).toBe('true');
		expect(screen.getByRole('searchbox', { name: 'Search by name' })).toBeTruthy();
		expect(server.calls).not.toContain('GET /api/v1/friends/hikes');
	});

	it('with a request waiting, People opens, and its tab says so', async () => {
		server.overview.friends = [sam];
		server.overview.incoming = [request('r1', person('p2', 'Zola', 'REQUEST_RECEIVED')), request('r2', person('p3', 'Ayesha', 'REQUEST_RECEIVED'))];
		signIn();
		render(Page);
		const people = await tabNamed('People, 2 new requests');
		expect(people.getAttribute('aria-selected')).toBe('true');
		expect(people.querySelector('.dot')?.getAttribute('aria-hidden')).toBe('true');
		expect(screen.getByRole('heading', { name: 'Requests' })).toBeTruthy();
	});

	it('one request waiting is "1 new request", and none leaves the tab plain', async () => {
		server.overview.incoming = [request('r1', person('p2', 'Zola', 'REQUEST_RECEIVED'))];
		signIn();
		render(Page);
		const people = await tabNamed('People, 1 new request');
		await fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
		await waitFor(() => expect(people.getAttribute('aria-label')).toBeNull());
		expect(people.querySelector('.dot')).toBeNull();
		// Answering the request does not move the reader to another tab.
		expect(people.getAttribute('aria-selected')).toBe('true');
	});

	it('?tab=people shows the People tab whatever else is so, and ?tab=hikes the Hikes tab', async () => {
		server.overview.friends = [sam];
		history.replaceState(null, '', '/friends?tab=people');
		signIn();
		const first = render(Page);
		expect((await tabNamed('People')).getAttribute('aria-selected')).toBe('true');
		expect(await screen.findByRole('heading', { name: 'Your friends' })).toBeTruthy();
		first.unmount();

		server.overview.incoming = [request('r1', person('p2', 'Zola', 'REQUEST_RECEIVED'))];
		history.replaceState(null, '', '/friends?tab=hikes');
		render(Page);
		expect((await tabNamed('Hikes')).getAttribute('aria-selected')).toBe('true');
	});

	it('choosing a tab shows it and keeps it in the address', async () => {
		server.overview.friends = [sam];
		server.hikePages = [[hike('h1', 'Sunday loop')]];
		signIn();
		render(Page);
		await screen.findByText('Sunday loop');
		await fireEvent.click(await tabNamed('People'));
		expect(location.search).toBe('?tab=people');
		expect(screen.getByRole('searchbox')).toBeTruthy();
		expect(screen.queryByText('Sunday loop')).toBeNull();
		await fireEvent.click(await tabNamed('Hikes'));
		expect(location.search).toBe('?tab=hikes');
		expect(await screen.findByText('Sunday loop')).toBeTruthy();
	});

	it('arrow keys move between the tabs, and only the one showing is in the tab order', async () => {
		server.overview.friends = [sam];
		signIn();
		render(Page);
		const hikes = await tabNamed('Hikes');
		const people = await tabNamed('People');
		expect(hikes.tabIndex).toBe(0);
		expect(people.tabIndex).toBe(-1);
		hikes.focus();
		await fireEvent.keyDown(hikes, { key: 'ArrowRight' });
		await waitFor(() => expect(document.activeElement).toBe(people));
		expect(people.getAttribute('aria-selected')).toBe('true');
		expect(people.tabIndex).toBe(0);
		await fireEvent.keyDown(people, { key: 'ArrowRight' });
		await waitFor(() => expect(document.activeElement).toBe(hikes));
		await fireEvent.keyDown(hikes, { key: 'End' });
		await waitFor(() => expect(people.getAttribute('aria-selected')).toBe('true'));
		await fireEvent.keyDown(people, { key: 'Home' });
		await waitFor(() => expect(hikes.getAttribute('aria-selected')).toBe('true'));
	});

	it('friends with nothing shared: says so', async () => {
		server.overview.friends = [sam];
		signIn();
		render(Page);
		expect(await screen.findByText("No hikes from your friends yet. When a friend finishes a hike and shares it, you'll see it here.")).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
	});

	it('no friends, on the Hikes tab: a way to the People tab', async () => {
		history.replaceState(null, '', '/friends?tab=hikes');
		signIn();
		render(Page);
		expect(await screen.findByText('Add a friend to see their hikes.')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Add a friend' }));
		expect((await tabNamed('People')).getAttribute('aria-selected')).toBe('true');
		expect(screen.getByRole('searchbox')).toBeTruthy();
	});

	it('no signal: says hikes need signal, and Try again asks again', async () => {
		server.overview.friends = [sam];
		server.hikePages = [[hike('h1', 'Sunday loop')]];
		server.online = false;
		signIn();
		render(Page);
		expect(await screen.findByText("Friends' hikes need signal.")).toBeTruthy();
		expect((await tabNamed('Hikes')).getAttribute('aria-selected')).toBe('true');
		server.online = true;
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(await screen.findByText('Sunday loop')).toBeTruthy();
		expect(screen.queryByText("Friends' hikes need signal.")).toBeNull();
	});

	it('an account whose address is not confirmed is told so, in the server\u2019s words', async () => {
		server.overview.friends = [sam];
		server.hikesStatus = { status: 403, detail: 'Confirm your email address first.' };
		signIn();
		render(Page);
		expect((await screen.findByRole('alert')).textContent).toBe('Confirm your email address first.');
	});

	it('Show more appends the next page, and goes when there is no more', async () => {
		server.overview.friends = [sam];
		server.hikePages = [[hike('h1', 'Sunday loop')], [hike('h2', 'Kasteelspoort')]];
		signIn();
		render(Page);
		await screen.findByText('Sunday loop');
		expect(screen.queryByText('Kasteelspoort')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
		expect(await screen.findByText('Kasteelspoort')).toBeTruthy();
		expect(screen.getByText('Sunday loop')).toBeTruthy();
		await waitFor(() => expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull());
		expect(server.calls.filter((c) => c === 'GET /api/v1/friends/hikes')).toHaveLength(2);
	});

	it('blocking a friend takes their hikes off the Hikes tab', async () => {
		server.overview.friends = [sam];
		server.hikePages = [[hike('h1', 'Sunday loop')]];
		signIn();
		render(Page);
		await screen.findByText('Sunday loop');
		server.hikePages = [[]];
		await fireEvent.click(await tabNamed('People'));
		await fireEvent.click(await screen.findByRole('button', { name: 'More about Sam van Wyk' }));
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Block' }));
		await fireEvent.click(within(screen.getByRole('group', { name: 'Block Sam van Wyk' })).getByRole('button', { name: 'Block' }));
		await waitFor(() => expect(screen.queryByText('Sam van Wyk')).toBeNull());
		await fireEvent.click(await tabNamed('Hikes'));
		expect(await screen.findByText('Add a friend to see their hikes.')).toBeTruthy();
		expect(screen.queryByText('Sunday loop')).toBeNull();
	});

	it('the first-visit intro still comes before either tab', async () => {
		server.me.friendsIntroSeen = false;
		server.overview.friends = [sam];
		signIn();
		render(Page);
		await waitFor(() => expect(document.querySelector('.ks-page')?.textContent).not.toContain('Loading'));
		expect(screen.queryByRole('tablist')).toBeNull();
	});
});

describe('On your hikes', () => {
	const someone = (displayName: string, avatarUrl: string | null = null) =>
		({ id: displayName, displayName, initials: 'XX', mutualFriends: 0, relation: 'FRIEND' as const, avatarUrl });
	const news = (hikeId: string, over: Partial<HikeNews>): HikeNews =>
		({ hikeId, title: 'Skeleton Gorge', routeId: null, newReactions: 0, newComments: 0, people: [someone('Sam van Wyk')], shared: true, reactionCount: 0, commentCount: 0, ...over });

	it('lists what friends said, above their hikes, each a link to that hike as they see it', async () => {
		server.overview.friends = [sam];
		server.hikePages = [[hike('h1', 'Sunday loop')]];
		server.news = [
			news('m1', { newComments: 2, people: [someone('Sam van Wyk'), someone('Thandi Nkosi')] }),
			news('m2', { newReactions: 1, people: [someone('Sam van Wyk', 'https://api.test/api/v1/pictures/a1')] }),
			news('m3', { newReactions: 1, newComments: 2 })
		];
		history.replaceState(null, '', '/friends?tab=hikes');
		signIn();
		render(Page);
		const list = await screen.findByRole('list', { name: 'New on your hikes' });
		const links = within(list).getAllByRole('link');
		expect(links.map((a) => a.querySelector(':scope > span:not(.faces)')!.textContent)).toEqual(['Sam and Thandi commented on Skeleton Gorge',
			'Sam said well done on Skeleton Gorge', '3 new on Skeleton Gorge']);
		expect(links[0].getAttribute('href')).toBe('/friends/hike?id=m1');
		// Their pictures, or initials, beside the line that names them.
		expect(links[0].querySelectorAll('.avatar')).toHaveLength(2);
		expect(links[1].querySelector<HTMLImageElement>('.avatar img')!.src).toBe('https://api.test/api/v1/pictures/a1');
		const hikes = await screen.findByRole('list', { name: "Friends' hikes" });
		expect(list.compareDocumentPosition(hikes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('what was seen stays listed under it, three at first, each a way back to the hike', async () => {
		server.overview.friends = [sam];
		server.news = [news('n1', { newComments: 1, commentCount: 1 }),
			...[1, 2, 3, 4].map((n) => news(`s${n}`, { title: `Seen ${n}`, reactionCount: 2, commentCount: 1 }))];
		history.replaceState(null, '', '/friends?tab=hikes');
		signIn();
		render(Page);
		const list = await screen.findByRole('list', { name: 'Seen on your hikes' });
		expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/friends/hike?id=s1', '/friends/hike?id=s2', '/friends/hike?id=s3']);
		expect(within(list).getAllByText('2 well done · 1 comment')).toHaveLength(3);
		await fireEvent.click(screen.getByRole('button', { name: 'Show all 4' }));
		expect(within(list).getAllByRole('link')).toHaveLength(4);
		expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull();
	});

	it('the Hikes tab says there is news while the People tab shows', async () => {
		server.overview.friends = [sam];
		server.news = [news('n1', { newComments: 1 })];
		history.replaceState(null, '', '/friends?tab=people');
		signIn();
		render(Page);
		const tab = await screen.findByRole('tab', { name: 'Hikes, news on 1 hike' });
		expect(tab.querySelector('.dot')).toBeTruthy();
	});

	it('with nothing said yet, says where it will show, and still leads to all your hikes', async () => {
		server.overview.friends = [sam];
		server.hikePages = [[hike('h1', 'Sunday loop')]];
		history.replaceState(null, '', '/friends?tab=hikes');
		signIn();
		render(Page);
		await screen.findByRole('list', { name: "Friends' hikes" });
		expect(screen.getByText("When a friend says something on a hike you've shared, it shows here.")).toBeTruthy();
		expect(screen.getByRole('link', { name: 'All your hikes' }).getAttribute('href')).toBe('/profile');
	});
});

describe('Hikes you commented on', () => {
	const anna = person('p9', 'Anna Botha', 'FRIEND');
	const zola = person('p8', 'Zola Khumalo', 'NONE');
	const later = (hikeId: string, over: Partial<HikeAnswers> = {}): HikeAnswers =>
		({ hikeId, title: 'Skeleton Gorge', routeId: null, owner: anna, commentCount: 2, newPeople: 1, people: [anna], ...over });

	it('has its own part, under "On your hikes", which says whose hike it is', async () => {
		server.overview.friends = [anna];
		server.answers = [later('f1', { newPeople: 2, people: [zola, anna] }), later('f2', { title: 'Seen one', newPeople: 0, commentCount: 1 })];
		history.replaceState(null, '', '/friends?tab=hikes');
		signIn();
		render(Page);
		const link = within(await screen.findByRole('list', { name: 'New on hikes you commented on' })).getByRole('link');
		expect(link.textContent).toContain('Zola and Anna commented after you on Skeleton Gorge');
		expect(link.textContent).toContain("Anna's hike");
		expect(link.getAttribute('href')).toBe('/friends/hike?id=f1');
		const seen = within(screen.getByRole('list', { name: 'Seen on hikes you commented on' })).getByRole('link');
		expect(seen.textContent).toContain("Anna's hike · 1 comment after yours");
		expect(seen.getAttribute('href')).toBe('/friends/hike?id=f2');
		expect(screen.queryByRole('list', { name: 'New on your hikes' })).toBeNull();
		expect(screen.getByRole('tab', { name: 'Hikes, news on 1 hike' }).querySelector('.dot')).toBeTruthy();
	});

	it('is not there with nothing to tell', async () => {
		server.overview.friends = [anna];
		history.replaceState(null, '', '/friends?tab=hikes');
		signIn();
		render(Page);
		await screen.findByRole('heading', { name: 'On your hikes' });
		expect(screen.queryByRole('heading', { name: 'Hikes you commented on' })).toBeNull();
	});
});

describe('Accepted requests', () => {
	it('are news on the People tab, each a way to their profile, and stay listed once seen', async () => {
		server.overview.friends = [sam];
		server.accepted = [{ person: sam, seen: false },
			...[1, 2, 3, 4].map((n) => ({ person: person(`s${n}`, `Seen${n} Friend`, 'FRIEND'), seen: true }))];
		signIn();
		render(Page);
		const link = within(await screen.findByRole('list', { name: 'New: accepted your request' })).getByRole('link');
		expect(link.textContent).toContain('Sam accepted your friend request');
		expect(link.getAttribute('href')).toBe('/profile?id=p1');
		expect(screen.getByRole('tab', { name: 'People, 1 request accepted' }).querySelector('.dot')).toBeTruthy();
		const earlier = screen.getByRole('list', { name: 'Accepted your request earlier' });
		expect(within(earlier).getAllByRole('link')).toHaveLength(3);
		await fireEvent.click(screen.getByRole('button', { name: 'Show all 4' }));
		expect(within(earlier).getAllByRole('link')).toHaveLength(4);
	});

	it('nothing is said of a request that is still waiting', async () => {
		server.overview.outgoing = [request('o1', person('p1', 'Sam van Wyk', 'REQUEST_SENT'))];
		signIn();
		render(Page);
		await screen.findByRole('heading', { name: 'Waiting for an answer' });
		expect(screen.queryByText(/accepted/)).toBeNull();
	});
});
