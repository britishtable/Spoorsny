import { render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FriendHike, SharedPhoto } from '$lib/friends/hikes';
import { loadRouteTitles } from '$lib/friends/route-titles';
import FriendHikeRow from './FriendHikeRow.svelte';

const sam = { id: 'p1', displayName: 'Sam van Wyk', initials: 'SV', mutualFriends: 0, relation: 'FRIEND' as const };
const photo = (id: string, description = ''): SharedPhoto =>
	({ id, description, takenAt: null, pin: null, width: 640, height: 480, thumbUrl: `https://media.test/${id}` });
const hike = (over: Partial<FriendHike> = {}): FriendHike => ({
	id: 'h1', person: sam, title: 'Sunday loop', routeId: null, date: '2026-07-14', distanceM: 12400, ascentM: 860, durationS: 15000,
	photoCount: 0, firstPhotos: [], ...over
});

afterEach(() => vi.unstubAllGlobals());

describe('FriendHikeRow', () => {
	it('every figure present', () => {
		render(FriendHikeRow, { hike: hike() });
		expect(screen.getByText('Sam van Wyk')).toBeTruthy();
		expect(screen.getByText('SV').getAttribute('aria-hidden')).toBe('true');
		expect(screen.getByText('Sunday loop')).toBeTruthy();
		expect(screen.getByText('14 July 2026 · 12.4 km · 860 m up · 4 h 10')).toBeTruthy();
	});

	it('what was said on it, each part only above zero', async () => {
		const { rerender } = render(FriendHikeRow, { hike: hike({ reactionCount: 3, commentCount: 2, reacted: true }) });
		expect(screen.getByText('3 well done · 2 comments')).toBeTruthy();
		await rerender({ hike: hike({ reactionCount: 0, commentCount: 1 }) });
		expect(screen.getByText('1 comment')).toBeTruthy();
		await rerender({ hike: hike({ reactionCount: 0, commentCount: 0 }) });
		expect(document.body.textContent).not.toMatch(/well done|comment/);
	});

	it('none present: the date only', () => {
		render(FriendHikeRow, { hike: hike({ distanceM: null, ascentM: null, durationS: null }) });
		expect(screen.getByText('14 July 2026')).toBeTruthy();
		expect(document.body.textContent).not.toContain('·');
	});

	it('a hike with neither a title nor a known route is "A hike"', () => {
		render(FriendHikeRow, { hike: hike({ title: '', date: null, distanceM: null, ascentM: null, durationS: null }) });
		expect(screen.getByText('A hike')).toBeTruthy();
	});

	it("a hike with a route and no title shows the route's name", async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ id: 'skeleton-gorge', title: 'Skeleton Gorge' }]))));
		await loadRouteTitles();
		render(FriendHikeRow, { hike: hike({ title: '', routeId: 'skeleton-gorge' }) });
		expect(screen.getByText('Skeleton Gorge')).toBeTruthy();
	});

	it('up to three thumbnails, and "+9" when there are more', () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 12, firstPhotos: [photo('a', 'The saddle'), photo('b'), photo('c')] }) });
		const imgs = [...document.querySelectorAll('img')];
		expect(imgs.map((i) => i.getAttribute('alt'))).toEqual(['The saddle', 'Photo', 'Photo']);
		expect(imgs.every((i) => i.getAttribute('loading') === 'lazy')).toBe(true);
		expect(imgs[0].getAttribute('src')).toBe('https://media.test/a');
		expect(screen.getByText('+9')).toBeTruthy();
	});

	it('no "+" when every photo is shown, and no strip with none', () => {
		const { unmount } = render(FriendHikeRow, { hike: hike({ photoCount: 2, firstPhotos: [photo('a'), photo('b')] }) });
		expect(document.querySelectorAll('img')).toHaveLength(2);
		expect(document.body.textContent).not.toContain('+');
		unmount();
		render(FriendHikeRow, { hike: hike() });
		expect(document.querySelector('.thumbs')).toBeNull();
	});

	it("the link's address", () => {
		render(FriendHikeRow, { hike: hike({ id: 'a b' }) });
		expect(screen.getByRole('link', { name: /Sunday loop/ }).getAttribute('href')).toBe('/friends/hike?id=a%20b');
		expect(screen.getByRole('link', { name: 'Sam van Wyk' }).getAttribute('href')).toBe('/profile?id=p1');
	});

	it('on a profile: no name, and your own hike opens as your own', () => {
		render(FriendHikeRow, { hike: hike(), by: false, href: '/hike?id=h1' });
		expect(screen.queryByText('Sam van Wyk')).toBeNull();
		expect(screen.getByRole('link').getAttribute('href')).toBe('/hike?id=h1');
	});
});
