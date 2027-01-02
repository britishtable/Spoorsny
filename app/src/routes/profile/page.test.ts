import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

const nav = vi.hoisted(() => ({ goto: vi.fn(async (_to: string) => {}) }));
vi.mock('$app/navigation', () => ({ goto: (to: string) => nav.goto(to) }));

import Page from './+page.svelte';
import { hikes, journalUnreadable } from '$lib/journal/store';
import type { Hike } from '$lib/data/types';
import { refreshNews } from '$lib/friends/news';
import { configureSession, restoreSession, type StoredSession } from '$lib/account/session';

const me = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
const sam = { id: 'p1', displayName: 'Sam van Wyk', initials: 'SV', mutualFriends: 0, relation: 'FRIEND', avatarUrl: 'https://media.test/sam' };
const full = {
	person: sam, mine: false, places: [{ region: 'cape-town', been: 23, of: 131 }],
	stats: { hikes: 12, distanceM: 143_400, ascentM: 9200, placesTotal: 31, placesThisYear: 7 }
};
const nothing = { ...full, places: [], stats: { hikes: 0, distanceM: 0, ascentM: 0, placesTotal: 0, placesThisYear: 0 } };
const hike = (id: string, title: string) => ({
	id, person: sam, title, routeId: null, date: '2026-07-14', distanceM: 12400, ascentM: 860, durationS: 15000, photoCount: 0, firstPhotos: []
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let profile: unknown;
let status: number;
let online: boolean;
let calls: string[];
let requests: unknown[];
let sendStatus: number;
let accepted: unknown[];

function signIn(signedIn = true) {
	const s: StoredSession = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: me };
	const f = (async (req: Request) => {
		if (!online) throw new TypeError('offline');
		const url = new URL(req.url);
		calls.push(`${req.method} ${url.pathname}${url.search}`);
		const p = url.pathname;
		if (p.endsWith('/profile')) return status === 200 ? json(profile) : json({ detail: status === 403 ? 'Confirm your email address first.' : "We couldn't find that person." }, status);
		if (p.endsWith('/hikes') && p.includes('/people/')) {
			return url.searchParams.get('before') ? json({ hikes: [hike('h2', 'Second')], next: null }) : json({ hikes: [hike('h1', 'First')], next: 'n1' });
		}
		if (p.endsWith('/places')) {
			return json([{ place: { landmarkId: 'a', name: "Maclear's Beacon", kind: 'peak', region: 'cape-town' }, times: 3 },
				{ place: { landmarkId: 'b', name: 'The hut', kind: 'hut', region: 'cape-town' }, times: 1 }]);
		}
		if (p === '/api/v1/activity/friends') return json({ answers: [], accepted });
		if (p === '/api/v1/friends') return json({ friends: [], incoming: requests, outgoing: [] });
		if (p === '/api/v1/friends/requests') return sendStatus === 200 ? json({ ...sam, relation: 'REQUEST_SENT' }) : json({ detail: "We couldn't find that person." }, sendStatus);
		return new Response(null, { status: 204 });
	}) as unknown as typeof fetch;
	configureSession({ storage: { load: () => (signedIn ? s : null), save: () => {}, clear: () => {} }, fetch: f, baseUrl: 'http://srv' });
	restoreSession();
}
const at = (search: string) => history.replaceState(null, '', `/profile${search}`);

beforeEach(() => {
	localStorage.clear();
	profile = full;
	status = 200;
	online = true;
	calls = [];
	requests = [];
	sendStatus = 200;
	accepted = [];
	nav.goto.mockClear();
	at('?id=p1');
	signIn();
});
afterEach(() => configureSession({ baseUrl: null }));

describe('profile page', () => {
	it('of their own does not say there are no hikes where those here could not be read', async () => {
		at('');
		profile = { ...nothing, person: me, mine: true };
		journalUnreadable.set(true);
		render(Page);
		expect((await screen.findByRole('alert')).textContent).toBe("The hikes here couldn't be read. Close Spoorsny and open it again.");
		expect(screen.queryByText('No hikes yet.')).toBeNull();
		journalUnreadable.set(false);
	});

	it("a friend's: picture, name, figures, places and hikes", async () => {
		render(Page);
		expect(await screen.findByRole('heading', { level: 1, name: 'Sam van Wyk' })).toBeTruthy();
		expect(document.querySelector('img')?.getAttribute('src')).toBe('https://media.test/sam');
		expect(within(screen.getByRole('list', { name: 'Figures' })).getAllByRole('listitem').map((x) => x.textContent))
			.toEqual(['12 hikes', '143 km recorded', '9,200 m climbed', '31 places, 7 this year']);
		expect(screen.getByText('Friends')).toBeTruthy();
		expect((await screen.findByRole('link', { name: /First/ })).getAttribute('href')).toBe('/friends/hike?id=h1');
		expect(screen.queryByText(/This is your profile/)).toBeNull();
	});

	it('a supporter has a mark beside the name', async () => {
		profile = { ...full, person: { ...sam, supporter: true } };
		const page = render(Page);
		expect(await screen.findByRole('img', { name: 'Supporter' })).toBeTruthy();
		expect(screen.getByRole('heading', { level: 1, name: 'Sam van Wyk' })).toBeTruthy();
		page.unmount();
		profile = full;
		render(Page);
		await screen.findByRole('heading', { level: 1, name: 'Sam van Wyk' });
		expect(screen.queryByRole('img', { name: 'Supporter' })).toBeNull();
	});

	it('opening the profile of someone who accepted your request makes that seen', async () => {
		accepted = [{ person: sam, seen: false }, { person: { ...sam, id: 'p2' }, seen: false }];
		await refreshNews();
		render(Page);
		await screen.findByRole('heading', { level: 1, name: 'Sam van Wyk' });
		await waitFor(() => expect(calls.filter((c) => c.includes('/accepted/'))).toEqual(['POST /api/v1/activity/accepted/p1/seen']));
	});

	it('a region opens to its places, asked for once', async () => {
		render(Page);
		const row = await screen.findByText('Cape Town: 23 of 131');
		const group = row.closest('details')!;
		for (const open of [true, false, true]) {
			group.open = open;
			await fireEvent(group, new Event('toggle'));
		}
		expect(await screen.findByText("Maclear's Beacon · 3 times")).toBeTruthy();
		expect(screen.getByText('The hut')).toBeTruthy();
		expect(calls.filter((c) => c.includes('/places'))).toEqual(['GET /api/v1/people/p1/places?region=cape-town']);
	});

	it('Show more brings the next page', async () => {
		render(Page);
		await fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
		expect(await screen.findByText('Second')).toBeTruthy();
		expect(screen.getByText('First')).toBeTruthy();
		expect(calls).toContain('GET /api/v1/people/p1/hikes?before=n1');
		expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
	});

	it('someone who shares nothing with you', async () => {
		profile = { ...nothing, person: { ...sam, relation: 'NONE' } };
		render(Page);
		expect(await screen.findByText('Nothing shared with you yet.')).toBeTruthy();
		expect(calls.some((c) => c.includes('/hikes'))).toBe(false);
		await fireEvent.click(screen.getByRole('button', { name: 'Add friend' }));
		expect((await screen.findByRole('button', { name: 'Request sent' }) as HTMLButtonElement).disabled).toBe(true);
	});

	it("someone who can't be asked by strangers", async () => {
		profile = { ...nothing, person: { ...sam, relation: 'NONE' } };
		sendStatus = 404;
		render(Page);
		await fireEvent.click(await screen.findByRole('button', { name: 'Add friend' }));
		expect((await screen.findByRole('alert')).textContent).toBe("You can't ask them from here. Ask them for their invite link.");
	});

	it('someone who has asked you: Accept', async () => {
		profile = { ...nothing, person: { ...sam, relation: 'REQUEST_RECEIVED' } };
		requests = [{ id: 'rq', person: sam, sentAt: '2026-12-20T10:00:00Z' }];
		render(Page);
		const accept = await screen.findByRole('button', { name: 'Accept' });
		profile = full;
		await fireEvent.click(accept);
		expect(await screen.findByText('Friends')).toBeTruthy();
		expect(calls).toContain('POST /api/v1/friends/requests/rq/accept');
	});

	it('the menu reports and blocks; blocking leaves the profile', async () => {
		render(Page);
		await fireEvent.click(await screen.findByRole('button', { name: 'More about Sam van Wyk' }));
		expect(screen.getByRole('menuitem', { name: 'Report' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Block' }));
		const ask = screen.getByRole('group', { name: 'Block Sam van Wyk' });
		expect(within(ask).getByText("Block Sam van Wyk? You'll stop being friends. Neither of you can find the other, and you stop seeing their reviews. What each of you said on the other's hikes is removed for good. They won't be told.")).toBeTruthy();
		await fireEvent.click(within(ask).getByRole('button', { name: 'Block' }));
		await waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/friends?tab=people'));
		expect(calls).toContain('PUT /api/v1/blocks/p1');
	});

	it('your own: says who sees what, links to your picture and to your own hikes', async () => {
		at('');
		profile = { ...full, mine: true, person: { ...sam, id: 'u1', displayName: 'Thandi', relation: 'NONE' } };
		render(Page);
		const line = await screen.findByText(/This is your profile/);
		expect(line.textContent?.replace(/\s+/g, ' ')).toBe("This is your profile. Friends see the hikes you've shared with Friends or Everyone. Anyone else who's signed in sees your name, your picture and the hikes you've shared with Everyone. Only you can see your places.");
		expect(screen.getByRole('link', { name: 'Change your picture' }).getAttribute('href')).toBe('/account');
		expect(screen.queryByRole('button', { name: /Add friend|More about/ })).toBeNull();
		expect((await screen.findByRole('link', { name: /First/ })).getAttribute('href')).toBe('/friends/hike?id=h1');
		// The journal knows who each is shared with, and a private one has nothing for others to see.
		const row = (visibility: Hike['visibility']) => hikes.set(new Map([['h1', { id: 'h1', owner: 'u1', deleted: false, visibility } as Hike]]));
		row('FRIENDS');
		await screen.findByText(/^Shared with Friends/);
		expect(screen.getByRole('link', { name: /First/ }).getAttribute('href')).toBe('/friends/hike?id=h1');
		row('PRIVATE');
		await screen.findByText(/^Only you/);
		expect(screen.getByRole('link', { name: /First/ }).getAttribute('href')).toBe('/hike?id=h1');
		hikes.set(new Map());
		expect(calls[0]).toBe('GET /api/v1/people/u1/profile');
	});

	it('your own with no signal: the last answer; anyone else needs signal', async () => {
		at('');
		profile = { ...full, mine: true, person: { ...sam, id: 'u1', displayName: 'Thandi' } };
		const first = render(Page);
		await screen.findByText('12 hikes');
		first.unmount();
		online = false;
		const second = render(Page);
		expect(await screen.findByText('Showing what we last knew.')).toBeTruthy();
		expect(screen.getByText('12 hikes')).toBeTruthy();
		second.unmount();
		at('?id=p1');
		render(Page);
		expect(await screen.findByText('Profiles need signal.')).toBeTruthy();
	});

	it('no profile for you, or not signed in, or not confirmed', async () => {
		status = 404;
		const gone = render(Page);
		expect(await screen.findByText("This person isn't on Spoorsny, or their profile isn't available to you.")).toBeTruthy();
		gone.unmount();
		status = 403;
		const refused = render(Page);
		expect((await screen.findByRole('alert')).textContent).toBe('Confirm your email address first.');
		refused.unmount();
		signIn(false);
		calls = [];
		render(Page);
		expect(await screen.findByText('Sign in to see profiles.')).toBeTruthy();
		expect(calls).toEqual([]);
	});
});
