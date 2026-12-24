import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SharedPhoto } from '$lib/friends/hikes';

const mocks = vi.hoisted(() => ({ fullPhotoUrl: vi.fn(), reportContent: vi.fn() }));
vi.mock('$lib/friends/hikes', async (original) => ({
	...(await original<typeof import('$lib/friends/hikes')>()),
	fullPhotoUrl: mocks.fullPhotoUrl
}));
vi.mock('$lib/friends/friends', async (original) => ({
	...(await original<typeof import('$lib/friends/friends')>()),
	reportContent: mocks.reportContent
}));

import SharedPhotos from './SharedPhotos.svelte';

const photo = (id: string, description = '', pin: [number, number] | null = null): SharedPhoto =>
	({ id, description, takenAt: null, pin, width: 640, height: 480, thumbUrl: `https://media.test/${id}-thumb` });
const three = () => [photo('a', 'The saddle', [18.4, -33.9]), photo('b'), photo('c')];

beforeEach(() => {
	mocks.fullPhotoUrl.mockReset().mockImplementation(async (id: string) => `https://media.test/${id}-full`);
	mocks.reportContent.mockReset().mockResolvedValue(undefined);
	HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
	HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});

describe('SharedPhotos', () => {
	it('the grid: a heading, and each thumbnail from its link', () => {
		render(SharedPhotos, { photos: three(), reportable: true });
		expect(screen.getByRole('heading', { name: 'Photos' })).toBeTruthy();
		const imgs = [...document.querySelectorAll('.grid img')] as HTMLImageElement[];
		expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['https://media.test/a-thumb', 'https://media.test/b-thumb', 'https://media.test/c-thumb']);
		expect(imgs.every((i) => i.getAttribute('loading') === 'lazy')).toBe(true);
	});

	it('names each thumbnail by its description, or its place in the list', () => {
		render(SharedPhotos, { photos: three(), reportable: true });
		expect(screen.getByRole('button', { name: 'The saddle' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Photo 2 of 3' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'Photo 3 of 3' })).toBeTruthy();
	});

	it('shows nothing at all with no photos', () => {
		render(SharedPhotos, { photos: [], reportable: true });
		expect(screen.queryByRole('heading')).toBeNull();
	});

	it('a tap opens the viewer on that photo, read-only, and asks for its full file', async () => {
		render(SharedPhotos, { photos: three(), reportable: true });
		await fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 3' }));
		expect(screen.getByRole('dialog', { name: 'Photo' })).toBeTruthy();
		expect(screen.getByText('Photo 2 of 3', { selector: '.count' })).toBeTruthy();
		expect(screen.queryByRole('textbox')).toBeNull();
		await waitFor(() => expect(mocks.fullPhotoUrl).toHaveBeenCalledWith('b'));
		await waitFor(() => expect((document.querySelector('.stage img') as HTMLImageElement).getAttribute('src')).toBe('https://media.test/b-full'));
	});

	it('`open` opens the viewer on the photo named: a dot tapped on the map', async () => {
		const { rerender } = render(SharedPhotos, { photos: three(), reportable: true, open: null });
		expect(screen.queryByRole('dialog')).toBeNull();
		await rerender({ open: 'c' });
		expect(screen.getByText('Photo 3 of 3', { selector: '.count' })).toBeTruthy();
	});

	it('closing the viewer puts focus back on the thumbnail', async () => {
		render(SharedPhotos, { photos: three(), reportable: true });
		await fireEvent.click(screen.getByRole('button', { name: 'The saddle' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(document.activeElement).toBe(screen.getByRole('button', { name: 'The saddle' }));
	});

	it('not reportable: the viewer has no Report photo', async () => {
		render(SharedPhotos, { photos: three(), reportable: false });
		await fireEvent.click(screen.getByRole('button', { name: 'The saddle' }));
		expect(screen.queryByRole('button', { name: 'Report photo' })).toBeNull();
	});

	it('a reported photo leaves the grid at once', async () => {
		const onreported = vi.fn();
		render(SharedPhotos, { photos: three(), reportable: true, onreported });
		await fireEvent.click(screen.getByRole('button', { name: 'Photo 2 of 3' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Report photo' }));
		expect(screen.getByRole('heading', { name: 'Report this photo' })).toBeTruthy();
		await fireEvent.click(screen.getByRole('radio', { name: 'Inappropriate photo' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
		await waitFor(() => expect(mocks.reportContent).toHaveBeenCalledWith({ type: 'PHOTO', id: 'b', label: 'this photo' }, 'PHOTO', ''));
		await waitFor(() => expect(document.querySelectorAll('.grid img')).toHaveLength(2));
		expect(onreported).toHaveBeenCalledWith('b');
		expect(document.querySelector('.grid [data-photo="b"]')).toBeNull();
	});

	it('reporting the only photo closes the viewer and the section', async () => {
		render(SharedPhotos, { photos: [photo('a')], reportable: true });
		await fireEvent.click(screen.getByRole('button', { name: 'Photo 1 of 1' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Report photo' }));
		await fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Done' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(screen.queryByRole('heading', { name: 'Photos' })).toBeNull();
	});
});
