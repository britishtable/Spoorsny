import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fullPhotoUrl: vi.fn() }));
vi.mock('$lib/friends/hikes', async (original) => ({
	...(await original<typeof import('$lib/friends/hikes')>()),
	fullPhotoUrl: mocks.fullPhotoUrl
}));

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

/** The pictures wait for the post to come into view: a test says when. */
let watched: { see: (inView?: boolean) => void; stopped: boolean }[] = [];
/** What loads: every address but these. */
let broken: string[] = [];

beforeEach(() => {
	watched = [];
	broken = [];
	mocks.fullPhotoUrl.mockReset().mockImplementation(async (id: string) => `https://media.test/${id}-full`);
	vi.stubGlobal('IntersectionObserver', class {
		constructor(told: (entries: { isIntersecting: boolean }[]) => void) {
			this.mine = { see: (inView = true) => told([{ isIntersecting: inView }]), stopped: false };
			watched.push(this.mine);
		}
		mine: (typeof watched)[number];
		observe() {}
		disconnect() { this.mine.stopped = true; }
	});
	vi.stubGlobal('Image', class {
		onload?: () => void;
		onerror?: () => void;
		set src(url: string) { queueMicrotask(() => (broken.includes(url) ? this.onerror?.() : this.onload?.())); }
	});
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const post = () => document.querySelector<HTMLElement>('.post')!;
const strip = () => document.querySelector<HTMLElement>('.strip')!;
const pictures = () => [...document.querySelectorAll<HTMLImageElement>('.strip img')];
const three = () => [photo('a', 'The saddle'), photo('b'), photo('c')];
/** Any move of the strip, by finger, mouse or key, is a scroll to the browser. */
const swipe = () => { strip().scrollLeft += 10; return fireEvent.scroll(strip()); };
/** Each part's class and text, from the top. */
const order = (...selectors: string[]) => {
	const at = selectors.map((s) => document.querySelector(s)!);
	expect(at.every(Boolean), selectors.join()).toBe(true);
	for (let i = 1; i < at.length; i++) {
		expect(at[i - 1].compareDocumentPosition(at[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `${selectors[i]} after ${selectors[i - 1]}`).toBeTruthy();
	}
};

describe('FriendHikeRow', () => {
	it('reads as a post: who and when, the picture, the name, the figures, the muted line, what was said', () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 1, firstPhotos: [photo('a')], loggedByHand: true, reactionCount: 3, commentCount: 2 }), note: 'Shared with Friends' });
		order('.avatar', '.person', '.when', '.strip', '.name', '.figures', '.about', '.said');
		expect(screen.getByText('SV').getAttribute('aria-hidden')).toBe('true');
		expect(document.querySelector<HTMLElement>('.avatar')!.style.getPropertyValue('--size')).toBe('34px');
		expect(screen.getByText('Sam van Wyk')).toBeTruthy();
		expect(document.querySelector('.when')?.textContent).toBe('14 July 2026');
		expect(document.querySelector('.name')?.textContent).toBe('Sunday loop');
		expect(document.querySelector('.about')?.textContent).toBe('Shared with Friends · Logged by hand');
		expect(document.querySelector('.said')?.textContent).toBe('3 well done · 2 comments');
	});

	it('its figures, each number above what it is, and none it does not have', async () => {
		const shown = () => [...document.querySelectorAll('.figures > *')].map((f) => [...f.children].map((x) => x.textContent));
		const { rerender } = render(FriendHikeRow, { hike: hike() });
		expect(shown()).toEqual([['12.4 km', 'Distance'], ['860 m', 'Climb'], ['4 h 10', 'Time']]);
		await rerender({ hike: hike({ ascentM: null }) });
		expect(shown()).toEqual([['12.4 km', 'Distance'], ['4 h 10', 'Time']]);
		await rerender({ hike: hike({ distanceM: null, ascentM: null, durationS: null }) });
		expect(document.querySelector('.figures')).toBeNull();
	});

	it('says "Today" and "Yesterday" for a hike just walked', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 6, 15, 0, 30) });
		const { rerender } = render(FriendHikeRow, { hike: hike({ date: '2026-07-15' }) });
		expect(document.querySelector('.when')?.textContent).toBe('Today');
		await rerender({ hike: hike({ date: '2026-07-14' }) });
		expect(document.querySelector('.when')?.textContent).toBe('Yesterday');
	});

	it('one logged by hand with no day says so in the muted line, and has no day at the top', () => {
		render(FriendHikeRow, { hike: hike({ date: null, distanceM: null, ascentM: null, durationS: null, loggedByHand: true }) });
		expect(document.querySelector('.when')).toBeNull();
		expect(document.querySelector('.about')?.textContent).toBe('Date not recorded · Logged by hand');
	});

	it('what was said on it, each part only above zero', async () => {
		const { rerender } = render(FriendHikeRow, { hike: hike({ reactionCount: 0, commentCount: 1 }) });
		expect(screen.getByText('1 comment')).toBeTruthy();
		await rerender({ hike: hike({ reactionCount: 0, commentCount: 0 }) });
		expect(document.body.textContent).not.toMatch(/well done|comment/);
		expect(document.querySelector('.said')).toBeNull();
		expect(document.querySelector('.about')).toBeNull();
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

	it("the links' addresses", () => {
		render(FriendHikeRow, { hike: hike({ id: 'a b' }) });
		expect(screen.getByRole('link', { name: /Sunday loop/ }).getAttribute('href')).toBe('/friends/hike?id=a%20b');
		expect(screen.getByRole('link', { name: 'Sam van Wyk' }).getAttribute('href')).toBe('/profile?id=p1');
	});

	it('on a profile: no picture of them and no name, only the day, and your own hike opens as your own', () => {
		render(FriendHikeRow, { hike: hike(), by: false, href: '/hike?id=h1' });
		expect(screen.queryByText('Sam van Wyk')).toBeNull();
		expect(document.querySelector('.avatar')).toBeNull();
		expect(document.querySelector('.when')?.textContent).toBe('14 July 2026');
		expect(screen.getByRole('link').getAttribute('href')).toBe('/hike?id=h1');
	});
});

describe("a post's pictures", () => {
	it('no photo: no picture and nothing in its place', () => {
		render(FriendHikeRow, { hike: hike() });
		expect(post().querySelector('img, .strip, .dots')).toBeNull();
	});

	it('one: the picture alone, with no dots and nothing to move', () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 1, firstPhotos: [photo('a', 'The saddle')] }) });
		expect(pictures().map((i) => i.alt)).toEqual(['The saddle']);
		expect(document.querySelector('.dots')).toBeNull();
		expect(strip().hasAttribute('tabindex')).toBe(false);
		expect(document.body.textContent).not.toContain('+');
	});

	it('up to three, each with its own words, and "+2" on the last when there are more inside', () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 5, firstPhotos: three() }) });
		expect(pictures().map((i) => i.alt)).toEqual(['The saddle', 'Photo', 'Photo']);
		expect(document.querySelectorAll('.dots > *')).toHaveLength(3);
		expect(pictures().every((i) => i.getAttribute('loading') === 'lazy')).toBe(true);
		expect(screen.getByText('+2').closest('.picture')).toBe(document.querySelector('.picture:last-child'));
	});

	it('two, and no more inside: a dot for each and no "+"', () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 2, firstPhotos: [photo('a'), photo('b')] }) });
		expect(pictures()).toHaveLength(2);
		expect(document.querySelectorAll('.dots > *')).toHaveLength(2);
		expect(document.body.textContent).not.toContain('+');
	});

	it('are not inside the link that opens the hike, and a tap on one opens it', async () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 3, firstPhotos: three() }) });
		expect(strip().closest('a')).toBeNull();
		const opened = vi.fn((e: Event) => e.preventDefault());
		screen.getByRole('link', { name: /Sunday loop/ }).addEventListener('click', opened);
		await fireEvent.click(pictures()[1]);
		expect(opened).toHaveBeenCalledTimes(1);
	});

	it('dragged sideways with a mouse, move and do not open the hike; the next tap does', async () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 3, firstPhotos: three() }) });
		const opened = vi.fn((e: Event) => e.preventDefault());
		screen.getByRole('link', { name: /Sunday loop/ }).addEventListener('click', opened);
		const at = (type: string, clientX: number) => {
			const e = new MouseEvent(type, { bubbles: true, clientX, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
			Object.defineProperties(e, { pointerType: { value: 'mouse' }, pointerId: { value: 1 } });
			return fireEvent(pictures()[0], e);
		};
		await at('pointerdown', 200);
		await at('pointermove', 80);
		expect(strip().scrollLeft).toBe(120);
		await at('pointerup', 80);
		await fireEvent.click(pictures()[0]);
		expect(opened).not.toHaveBeenCalled();
		await at('pointerdown', 80);
		await at('pointerup', 80);
		await fireEvent.click(pictures()[0]);
		expect(opened).toHaveBeenCalledTimes(1);
	});

	it('move with the arrow keys, and the dots say which one is showing', async () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 3, firstPhotos: three() }) });
		Object.defineProperty(strip(), 'clientWidth', { value: 320 });
		expect(strip().getAttribute('tabindex')).toBe('0');
		const showing = () => [...document.querySelectorAll('.dots > *')].findIndex((d) => d.classList.contains('on'));
		expect(showing()).toBe(0);
		await fireEvent.keyDown(strip(), { key: 'ArrowRight' });
		await fireEvent.keyDown(strip(), { key: 'ArrowRight' });
		await fireEvent.keyDown(strip(), { key: 'ArrowRight' });
		expect([strip().scrollLeft, showing()]).toEqual([640, 2]);
		await fireEvent.keyDown(strip(), { key: 'ArrowLeft' });
		expect([strip().scrollLeft, showing()]).toEqual([320, 1]);
		// Swiped: the dots follow where the strip is.
		strip().scrollLeft = 0;
		await fireEvent.scroll(strip());
		expect(showing()).toBe(0);
	});

	it('leave the arrow keys alone when another key is held: Alt and Left goes back a page', async () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 3, firstPhotos: three() }) });
		Object.defineProperty(strip(), 'clientWidth', { value: 320 });
		await fireEvent.keyDown(strip(), { key: 'ArrowRight' });
		for (const held of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
			// fireEvent gives false when the key was taken.
			expect(await fireEvent.keyDown(strip(), { key: 'ArrowLeft', [held]: true }), held).toBe(true);
			expect(strip().scrollLeft, held).toBe(320);
		}
	});

	it('are asked for again when the list is loaded again with the post still on screen, and no longer watched once it goes', async () => {
		mocks.fullPhotoUrl.mockRejectedValue(new Error('no signal'));
		const of = () => hike({ photoCount: 1, firstPhotos: [photo('a')] });
		const { rerender, unmount } = render(FriendHikeRow, { hike: of() });
		watched[0].see();
		await waitFor(() => expect(mocks.fullPhotoUrl).toHaveBeenCalledTimes(1));
		await new Promise((r) => setTimeout(r, 0));
		mocks.fullPhotoUrl.mockImplementation(async (id: string) => `https://media.test/${id}-full`);
		await rerender({ hike: of() });
		// Watching afresh: a real observer says at once what is in view.
		expect(watched).toHaveLength(2);
		expect(watched[0].stopped).toBe(true);
		watched[1].see();
		await waitFor(() => expect(pictures()[0].src).toBe('https://media.test/a-full'));
		unmount();
		expect(watched[1].stopped).toBe(true);
	});

	it('are small until the post comes into view, then the first is the full file, and the rest once the strip first moves', async () => {
		render(FriendHikeRow, { hike: hike({ photoCount: 3, firstPhotos: three() }) });
		const srcs = () => pictures().map((i) => i.src.replace('https://media.test/', ''));
		const asked = () => mocks.fullPhotoUrl.mock.calls.map(([id]) => id);
		watched[0].see(false);
		expect(asked()).toEqual([]);
		watched[0].see();
		await waitFor(() => expect(srcs()).toEqual(['a-full', 'b', 'c']));
		watched[0].see();
		expect(asked()).toEqual(['a']);
		await swipe();
		await waitFor(() => expect(srcs()).toEqual(['a-full', 'b-full', 'c-full']));
		await swipe();
		watched[0].see();
		expect(asked()).toEqual(['a', 'b', 'c']);
	});

	it('keep the small file when the full one may not be had or does not load, and ask again next time', async () => {
		mocks.fullPhotoUrl.mockImplementation(async (id: string) => {
			if (id === 'a') throw new Error('no signal');
			return id === 'b' ? null : `https://media.test/${id}-full`;
		});
		broken = ['https://media.test/c-full'];
		render(FriendHikeRow, { hike: hike({ photoCount: 3, firstPhotos: three() }) });
		watched[0].see();
		await swipe();
		await new Promise((r) => setTimeout(r, 0));
		expect(pictures().map((i) => i.src)).toEqual(['https://media.test/a', 'https://media.test/b', 'https://media.test/c']);
		broken = [];
		mocks.fullPhotoUrl.mockImplementation(async (id: string) => `https://media.test/${id}-full`);
		watched[0].see();
		await waitFor(() => expect(pictures()[2].src).toBe('https://media.test/c-full'));
		expect(pictures()[0].src).toBe('https://media.test/a-full');
		// The server said the reader may not have this one: that is not asked twice.
		expect(pictures()[1].src).toBe('https://media.test/b');
	});
});

describe("the picture of the hike's map", () => {
	const MAP = { url: 'https://media.test/map/f1?expires=1', width: 960, height: 720 };
	const map = () => pictures().find((i) => i.alt === 'Map of the hike');
	const alts = () => pictures().map((i) => i.alt);
	const dots = () => document.querySelectorAll('.dots > *').length;
	const lead = (over: Partial<FriendHike> = {}) => hike({ photoCount: 5, firstPhotos: three(), mapPicture: MAP, routeFirst: true, ...over });

	it('with no photos stands alone, asked for once the post comes into view, and a tap opens the hike', async () => {
		render(FriendHikeRow, { hike: hike({ mapPicture: MAP }) });
		expect(alts()).toEqual(['Map of the hike']);
		expect(dots()).toBe(0);
		expect(strip().hasAttribute('tabindex')).toBe(false);
		expect(document.body.textContent).not.toContain('+');
		expect(map()!.hasAttribute('src')).toBe(false);
		watched[0].see(false);
		expect(map()!.hasAttribute('src')).toBe(false);
		watched[0].see();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
		expect(mocks.fullPhotoUrl).not.toHaveBeenCalled();
		const opened = vi.fn((e: Event) => e.preventDefault());
		screen.getByRole('link', { name: /Sunday loop/ }).addEventListener('click', opened);
		await fireEvent.click(map()!);
		expect(opened).toHaveBeenCalledTimes(1);
	});

	it('comes after the photos, with a dot of its own, and "+2" stays on the last photo; it loads once the strip first moves', async () => {
		render(FriendHikeRow, { hike: lead({ routeFirst: false }) });
		expect(alts()).toEqual(['The saddle', 'Photo', 'Photo', 'Map of the hike']);
		expect(dots()).toBe(4);
		expect(screen.getByText('+2').closest('.picture')).toBe(pictures()[2].closest('.picture'));
		watched[0].see();
		await waitFor(() => expect(pictures()[0].src).toBe('https://media.test/a-full'));
		expect(map()!.hasAttribute('src')).toBe(false);
		await swipe();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
	});

	it('leads when the walker put the route first; then the photos are the ones that wait for the strip to move', async () => {
		render(FriendHikeRow, { hike: lead() });
		expect(alts()).toEqual(['Map of the hike', 'The saddle', 'Photo', 'Photo']);
		expect(dots()).toBe(4);
		expect(screen.getByText('+2').closest('.picture')).toBe(document.querySelector('.picture:last-child'));
		watched[0].see();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
		expect(mocks.fullPhotoUrl).not.toHaveBeenCalled();
		await swipe();
		await waitFor(() => expect(mocks.fullPhotoUrl.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'c']));
	});

	it('beside one photo makes two, with no "+"', () => {
		render(FriendHikeRow, { hike: lead({ photoCount: 1, firstPhotos: [photo('a')], routeFirst: false }) });
		expect(alts()).toEqual(['Photo', 'Map of the hike']);
		expect(dots()).toBe(2);
		expect(strip().getAttribute('tabindex')).toBe('0');
		expect(document.body.textContent).not.toContain('+');
	});

	it('is out of sight until it has loaded: its place is plain meanwhile', async () => {
		render(FriendHikeRow, { hike: hike({ mapPicture: MAP }) });
		watched[0].see();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
		expect(map()!.classList.contains('waiting')).toBe(true);
		await fireEvent.load(map()!);
		expect(map()!.classList.contains('waiting')).toBe(false);
	});

	it('gone from the server, leaves nothing in its place, until the list brings another', async () => {
		const { rerender } = render(FriendHikeRow, { hike: hike({ mapPicture: MAP }) });
		watched[0].see();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
		await fireEvent.error(map()!);
		expect(post().querySelector('img, .strip, .dots, .pictures')).toBeNull();
		await rerender({ hike: hike({ mapPicture: { ...MAP, url: 'https://media.test/map/f2?expires=2' } }) });
		watched.at(-1)!.see();
		await waitFor(() => expect(map()!.src).toBe('https://media.test/map/f2?expires=2'));
	});

	it('gone because its link had run out, is back when the list brings a new link to the same picture', async () => {
		const { rerender } = render(FriendHikeRow, { hike: hike({ mapPicture: MAP }) });
		watched[0].see();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
		await fireEvent.error(map()!);
		expect(map()).toBeUndefined();
		const fresh = 'https://media.test/map/f1?expires=2';
		await rerender({ hike: hike({ mapPicture: { ...MAP, url: fresh } }) });
		watched.at(-1)!.see();
		await waitFor(() => expect(map()!.src).toBe(fresh));
	});

	it('gone while it led, gives its place to the photos, and the first of them is asked for', async () => {
		render(FriendHikeRow, { hike: lead() });
		watched[0].see();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
		await fireEvent.error(map()!);
		expect(alts()).toEqual(['The saddle', 'Photo', 'Photo']);
		expect(dots()).toBe(3);
		expect(screen.getByText('+2')).toBeTruthy();
		watched.at(-1)!.see();
		await waitFor(() => expect(mocks.fullPhotoUrl.mock.calls.map(([id]) => id)).toEqual(['a']));
	});

	it('is not fetched again when the list loads again with a new link to the same picture', async () => {
		const { rerender } = render(FriendHikeRow, { hike: hike({ mapPicture: MAP }) });
		watched[0].see();
		await waitFor(() => expect(map()!.src).toBe(MAP.url));
		await fireEvent.load(map()!);
		await rerender({ hike: hike({ mapPicture: { ...MAP, url: 'https://media.test/map/f1?expires=2' } }) });
		watched.at(-1)!.see();
		expect(map()!.src).toBe(MAP.url);
		expect(map()!.classList.contains('waiting')).toBe(false);
	});

	it('none, or a server that does not keep them: as before', () => {
		render(FriendHikeRow, { hike: hike({ mapPicture: null, routeFirst: true, photoCount: 2, firstPhotos: [photo('a'), photo('b')] }) });
		expect(alts()).toEqual(['Photo', 'Photo']);
		expect(dots()).toBe(2);
	});
});
