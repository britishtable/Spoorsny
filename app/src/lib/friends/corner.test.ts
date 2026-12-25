import { get, type Writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '$lib/account/session';

// Stand-ins for the stores the count is made of, so each can be set on its own.
const from = vi.hoisted(() => ({}) as {
	session: Writable<SessionUser | null>; incoming: Writable<number>; accepted: Writable<number>; news: Writable<number>;
});
vi.mock('$lib/account/session', async () => {
	const { writable } = await import('svelte/store');
	return { session: (from.session = writable(null)) };
});
vi.mock('./friends', async () => {
	const { writable } = await import('svelte/store');
	return { incomingCount: (from.incoming = writable(0)) };
});
vi.mock('./news', async () => {
	const { writable } = await import('svelte/store');
	return { acceptedCount: (from.accepted = writable(0)), newsCount: (from.news = writable(0)) };
});

import { badgeText, cornerName, friendsNew } from './corner';

const thandi: SessionUser = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' };

describe('the friends button in the corner', () => {
	beforeEach(() => {
		from.session.set(null);
		from.incoming.set(0);
		from.accepted.set(0);
		from.news.set(0);
	});

	it.each([[0, ''], [-1, ''], [1, '1'], [9, '9'], [10, '9+'], [42, '9+']])('badgeText(%i) is "%s"', (n, t) => expect(badgeText(n)).toBe(t));

	it('names the true number', () => {
		expect(cornerName(0)).toBe('Friends');
		expect(cornerName(1)).toBe('Friends, 1 new');
		expect(cornerName(12)).toBe('Friends, 12 new');
	});

	it('adds requests, accepted requests and hike news, and is 0 signed out', () => {
		from.incoming.set(1);
		from.accepted.set(2);
		from.news.set(3);
		expect(get(friendsNew)).toBe(0);
		from.session.set(thandi);
		expect(get(friendsNew)).toBe(6);
		from.session.set(null);
		expect(get(friendsNew)).toBe(0);
	});
});
