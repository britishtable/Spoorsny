import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { configureSession, restoreSession } from '$lib/account/session';
import { refreshFriends } from '$lib/friends/friends';
import { refreshNews } from '$lib/friends/news';
import FriendsCorner from './FriendsCorner.svelte';

const person = (id: string, relation: 'REQUEST_RECEIVED' | 'FRIEND') => ({ id, displayName: id, initials: 'P', mutualFriends: 0, relation });
const request = (n: number) => ({ id: `r${n}`, sentAt: '2026-12-21T10:00:00Z', person: person(`p${n}`, 'REQUEST_RECEIVED') });
const accepted = (n: number) => ({ person: person(`f${n}`, 'FRIEND'), seen: false });
const news = (n: number) => ({ hikeId: `h${n}`, title: 'Tokai loop', routeId: null, newReactions: 1, newComments: 0, shared: true, reactionCount: 1, commentCount: 0, people: [] });
const many = <T>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, i) => make(i));

/** Signs in and loads what is new as the server gives it, through the real stores. */
async function load(requests: number, answered: number, hikes: number) {
	const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
	const saved = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
	const answer = (url: string) =>
		url.endsWith('/activity/hikes') ? many(hikes, news)
			: url.endsWith('/activity/friends') ? { answers: [], accepted: many(answered, accepted) }
				: { friends: [], incoming: many(requests, request), outgoing: [] };
	configureSession({
		storage: { load: () => saved, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
		fetch: (async (r: Request) => new Response(JSON.stringify(answer(r.url)), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
	});
	restoreSession();
	await refreshFriends();
	await refreshNews();
}

describe('FriendsCorner', () => {
	afterEach(() => configureSession({ baseUrl: null }));

	it('is a link to Friends with no badge when nothing is new', async () => {
		await load(0, 0, 0);
		render(FriendsCorner);
		const link = screen.getByRole('link', { name: 'Friends' });
		expect(link.getAttribute('href')).toMatch(/\/friends$/);
		expect(link.querySelector('.badge')).toBeNull();
	});

	it('shows 9+ and names 12 when twelve things are new', async () => {
		await load(5, 4, 3);
		render(FriendsCorner);
		const badge = screen.getByRole('link', { name: 'Friends, 12 new' }).querySelector('.badge');
		expect(badge?.textContent).toBe('9+');
		expect(badge?.getAttribute('aria-hidden')).toBe('true');
	});
});
