import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { get, type Writable } from 'svelte/store';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FreeChoice, RegionLimitView } from './region-limit';

// What the hiker sees of the offline-region limit, from a limit and a phone given by the test.
type S = Writable<Record<string, unknown>>;
const h = vi.hoisted(() => ({
	limit: null as unknown as Writable<RegionLimitView>,
	packs: null as unknown as Writable<Record<string, unknown>>,
	hike: null as unknown as Writable<unknown>,
	fresh: null as unknown as Writable<unknown>,
	used: null as unknown as Writable<number>,
	session: null as unknown as Writable<unknown>,
	page: { route: { id: '/settings' as string } },
	download: vi.fn(async (_id: string) => 'tried' as 'tried' | 'sheet'),
	remove: vi.fn(async (_id: string) => {}),
	make: vi.fn(async (_g: string): Promise<FreeChoice> => ({ result: 'ok' })),
	keep: vi.fn(async (_g: string | null) => {})
}));
vi.mock('$app/state', () => ({ page: h.page }));
vi.mock('$lib/hike/session.svelte', async () => {
	h.hike = (await import('svelte/store')).writable(null);
	return { hikeSession: h.hike };
});
vi.mock('$lib/account/session', async (real) => {
	h.session = (await import('svelte/store')).writable({ id: 'u1' });
	return { ...(await real<object>()), session: h.session };
});
vi.mock('./entitlement', async (real) => {
	h.fresh = (await import('svelte/store')).writable({});
	return { ...(await real<object>()), freshPremium: h.fresh };
});
vi.mock('./region-limit', async (real) => {
	const actual = await real<typeof import('./region-limit')>();
	h.limit = (await import('svelte/store')).writable();
	return {
		...actual, regionLimit: h.limit, makeFreeGroup: h.make, answerWhichToKeep: h.keep,
		askMayDownload: async (id: string) => actual.mayDownload(actual.groupOfId(id), get(h.limit))
	};
});
vi.mock('$lib/map/region-packs', async () => {
	const { writable } = await import('svelte/store');
	h.packs = writable({}) as S;
	h.used = writable(92_000_000);
	const regions = ['cape-town', 'cederberg'].map((id) => ({ id, bytes: 46_000_000, version: 'v1', files: [] }));
	return {
		regionPacks: h.packs, regionPacksOn: writable(true), regionPacksAvailable: () => true, usedBytes: h.used,
		offeredRegions: writable(regions), manifest: () => ({ regions }), downloadRegionPack: h.download, deleteRegionPack: h.remove
	};
});

import DownloadedMaps from '$lib/components/DownloadedMaps.svelte';
import FirstRun from '$lib/components/FirstRun.svelte';
import PremiumNotice from '$lib/components/PremiumNotice.svelte';
import RegionPackRow from '$lib/components/RegionPackRow.svelte';
import { currentRegion, regionById } from '$lib/map/region';
import { groupName } from './region-limit';
import { day } from './words';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const on = (days: number) => day(at(days), Date.now());
const view = (over: Partial<RegionLimitView> = {}) => h.limit.set({
	limit: true, premium: false, freeGroup: 'cape-town', pausedGroups: [], groupsOnPhone: ['cape-town'], changeFrom: null,
	endedAt: null, stayUntil: null, askWhichToKeep: false, suggestedGroup: 'cape-town', ...over
});
const ready = { status: 'ready', progress: 1, version: 'v1', bytes: 46_000_000 };
const both = { groupsOnPhone: ['cape-town', 'cederberg'] };
const words = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const wifi = async () => 'wifi' as const;
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
	localStorage.clear();
	vi.clearAllMocks();
	h.page.route.id = '/settings';
	h.hike.set(null);
	h.fresh.set({});
	h.packs.set({ 'cape-town': ready, cederberg: { status: 'absent', progress: 0 } });
	view();
});

it('names a group as a sentence does', () => {
	expect(['cape-town', 'cederberg', 'drakensberg', 'wild-coast'].map(groupName))
		.toEqual(['Cape Town', 'the Cederberg', 'the Drakensberg', 'the Wild Coast and Pondoland']);
});

describe('the sheet in place of a second region', () => {
	const open = async () => {
		render(RegionPackRow, { regionId: 'cederberg', connection: wifi });
		await fireEvent.click(button('Download (46 MB)'));
		return screen.findByRole('dialog', { name: 'More offline maps', hidden: true });
	};

	it('says what is free and what Premium gives, and Not now leaves everything as it was', async () => {
		const sheet = await open();
		expect(words(sheet)).toContain('Your free offline map is Cape Town. Premium keeps every region on your phone.');
		expect(screen.getByRole('link', { name: 'See Premium' }).getAttribute('href')).toBe('/premium');
		await fireEvent.click(button('Not now'));
		expect(screen.queryByRole('dialog')).toBeNull();
		expect(h.download).not.toHaveBeenCalled();
		expect(h.make).not.toHaveBeenCalled();
	});

	it('asks before the free map changes, then downloads', async () => {
		const sheet = await open();
		await fireEvent.click(button('Make the Cederberg my free map'));
		expect(words(sheet)).toContain(`Make the Cederberg your free offline map? The Cape Town map will be paused on this phone. You can change again after ${on(30)}.`);
		expect(h.make).not.toHaveBeenCalled();
		h.make.mockImplementationOnce(async () => { view({ freeGroup: 'cederberg' }); return { result: 'ok' }; });
		await fireEvent.click(button('Change'));
		await waitFor(() => expect(h.download).toHaveBeenCalledWith('cederberg'));
		expect(h.make).toHaveBeenCalledWith('cederberg');
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it('says from when it can change, where it cannot yet', async () => {
		view({ changeFrom: at(21) });
		const sheet = await open();
		expect(words(sheet)).toContain(`You can change your free map after ${on(21)}.`);
		expect(screen.queryByRole('button', { name: /my free map/ })).toBeNull();
	});

	it('with no answer changes nothing and says so; refused, it goes back to say what the free map is', async () => {
		const sheet = await open();
		await fireEvent.click(button('Make the Cederberg my free map'));
		h.make.mockResolvedValueOnce({ result: 'failed' });
		await fireEvent.click(button('Change'));
		expect(words(await screen.findByRole('alert', { hidden: true }))).toBe("Couldn't change your free map. Try again with signal.");
		h.make.mockImplementationOnce(async () => {
			view({ freeGroup: 'hex-river', changeFrom: at(25) });
			return { result: 'refused', freeGroup: 'hex-river', changeFrom: at(25) };
		});
		await fireEvent.click(button('Change'));
		await waitFor(() => expect(words(sheet)).toContain('Your free offline map is the Hex River.'));
		expect(words(sheet)).toContain(`You can change your free map after ${on(25)}.`);
		expect(h.download).not.toHaveBeenCalled();
	});

	it("the phone's Back steps back from the question, then closes the sheet", async () => {
		const sheet = await open();
		await fireEvent.click(button('Make the Cederberg my free map'));
		const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
		expect(back()).toBe(false);
		await waitFor(() => expect(words(sheet)).toContain('Premium keeps every region'));
		back();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});

	it('is not to be had in hiking mode, which offers no download that would open it', () => {
		h.hike.set({});
		render(RegionPackRow, { regionId: 'cederberg', connection: wifi });
		expect(screen.queryByRole('button')).toBeNull();
	});
});

describe('Downloaded maps', () => {
	const lapsed = { ...both, endedAt: at(-1), stayUntil: at(6) };

	it('says until when the other maps stay, with or without a Premium that ended', () => {
		view(lapsed);
		const first = render(DownloadedMaps);
		expect(first.container.querySelector('.stays')!.textContent).toBe(`Premium ended on ${on(-1)}. These maps stay on this phone until ${on(6)}.`);
		first.unmount();
		view({ ...lapsed, endedAt: null });
		const never = render(DownloadedMaps);
		expect(never.container.querySelector('.stays')!.textContent)
			.toBe(`Offline maps beyond your free one are part of Premium. These maps stay on this phone until ${on(6)}.`);
	});

	it('says nothing of it with Premium, with no limit, or once the day is past', () => {
		for (const over of [{ premium: true }, { limit: false }, { stayUntil: at(-1) }, { pausedGroups: ['cederberg'] }]) {
			view({ ...lapsed, ...over });
			const { container, unmount } = render(DownloadedMaps);
			expect(container.querySelector('.stays')).toBeNull();
			unmount();
		}
	});

	it('a paused map says so, with Delete and nothing else', async () => {
		h.packs.set({ cederberg: { ...ready, status: 'paused', updateTo: 'v2' } });
		view({ ...both, pausedGroups: ['cederberg'], endedAt: at(-9), stayUntil: at(-2) });
		render(RegionPackRow, { regionId: 'cederberg', connection: wifi });
		expect(screen.getByText('Paused · on this phone, 46 MB')).toBeTruthy();
		expect(screen.getAllByRole('button').map(words)).toEqual(['Delete']);
		await fireEvent.click(button('Delete'));
		expect(h.remove).toHaveBeenCalledWith('cederberg');
	});

	it('asks which map to keep, offering the one the map was last on', async () => {
		view({ ...both, freeGroup: null, askWhichToKeep: true, suggestedGroup: 'cederberg' });
		render(DownloadedMaps);
		screen.getByRole('dialog', { name: 'Which map do you want to keep?', hidden: true });
		expect((screen.getByLabelText('The Cederberg') as HTMLInputElement).checked).toBe(true);
		await fireEvent.click(screen.getByLabelText('Cape Town'));
		await fireEvent.click(button('Keep this map'));
		expect(h.keep).toHaveBeenCalledWith('cape-town');
	});

	it('closing that question keeps the one offered; on a hike it is not asked', async () => {
		view({ ...both, freeGroup: null, askWhichToKeep: true });
		const { unmount } = render(DownloadedMaps);
		window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
		expect(h.keep).toHaveBeenCalledWith(null);
		unmount();
		h.hike.set({});
		render(DownloadedMaps);
		expect(screen.queryByRole('dialog')).toBeNull();
	});
});

it('first run offers no second download, and says nothing of Premium', async () => {
	currentRegion.set(regionById('cederberg'));
	const { container } = render(FirstRun, { onclose: vi.fn(), connection: wifi });
	await fireEvent.click(button('Next'));
	expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
	expect(words(container)).toContain('With signal, this map loads as you look at it.');
	expect(words(container)).not.toMatch(/Premium|free/);
	currentRegion.set(regionById('cape-town'));
});

describe('Downloaded maps during a hike', () => {
	it('says nothing of Premium, and opens no sheet then or when the hike is over', async () => {
		h.packs.set({ 'cape-town': { status: 'absent', progress: 0 }, cederberg: { status: 'absent', progress: 0 } });
		h.used.set(0);
		currentRegion.set(regionById('cederberg'));
		view({ groupsOnPhone: [], endedAt: at(-1), stayUntil: at(6) });
		h.hike.set({});
		const { container } = render(DownloadedMaps, { connection: wifi });
		expect(container.querySelector('.stays')).toBeNull();
		expect(screen.queryByRole('button', { name: /^Download the Cederberg|^Download Cederberg/ })).toBeNull();
		expect(words(container)).not.toMatch(/Premium/);
		// Refused only after the tap: the answer changed in between.
		view({ groupsOnPhone: [], freeGroup: null });
		h.download.mockResolvedValueOnce('sheet');
		await fireEvent.click(await screen.findByRole('button', { name: /^Download Cederberg/ }));
		await waitFor(() => expect(h.download).toHaveBeenCalled());
		expect(screen.queryByRole('dialog')).toBeNull();
		h.hike.set(null);
		await new Promise((r) => setTimeout(r, 0));
		expect(screen.queryByRole('dialog')).toBeNull();
		currentRegion.set(regionById('cape-town'));
		h.used.set(92_000_000);
	});

	it('closes a sheet already open when the hike begins', async () => {
		h.packs.set({ cederberg: { status: 'absent', progress: 0 } });
		h.used.set(0);
		currentRegion.set(regionById('cederberg'));
		render(DownloadedMaps, { connection: wifi });
		await fireEvent.click(button('Download Cederberg (46 MB)'));
		await screen.findByRole('dialog', { name: 'More offline maps', hidden: true });
		h.hike.set({});
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		currentRegion.set(regionById('cape-town'));
		h.used.set(92_000_000);
	});
});

it('signed out, the sheet does not say that a map will be paused, as none is', async () => {
	h.session.set(null);
	render(RegionPackRow, { regionId: 'cederberg', connection: wifi });
	await fireEvent.click(button('Download (46 MB)'));
	await fireEvent.click(await screen.findByRole('button', { name: 'Make the Cederberg my free map', hidden: true }));
	const text = words(screen.getByRole('dialog', { hidden: true }));
	expect(text).toContain('Make the Cederberg your free offline map?');
	expect(text).not.toContain('paused');
	h.session.set({ id: 'u1' });
});

describe('the notice that Premium ended', () => {
	const lapsed = { ...both, endedAt: at(-1), stayUntil: at(6) };

	it('says what changes and by when, and is not said again the next time the app opens', async () => {
		view(lapsed);
		const first = render(PremiumNotice);
		expect(words(screen.getByRole('status'))).toBe(
			`Premium ended on ${on(-1)}. One offline map stays free. Your other maps work with no signal until ${on(6)}, and are then paused, not deleted. See Premium Close`);
		await waitFor(() => expect(localStorage.getItem('spoorsny.premiumEnded')).toBe(lapsed.endedAt));
		first.unmount();
		render(PremiumNotice);
		expect(screen.queryByRole('status')).toBeNull();
	});

	it('waits for an answer from the server, and for the hiker to leave the map', () => {
		view(lapsed);
		h.fresh.set(null);
		const offline = render(PremiumNotice);
		expect(screen.queryByRole('status')).toBeNull();
		offline.unmount();
		h.fresh.set({});
		h.page.route.id = '/';
		render(PremiumNotice);
		expect(screen.queryByRole('status')).toBeNull();
		expect(localStorage.getItem('spoorsny.premiumEnded')).toBeNull();
	});

	it('is not for someone who never had Premium', () => {
		view({ ...lapsed, endedAt: null });
		render(PremiumNotice);
		expect(screen.queryByRole('status')).toBeNull();
	});
});
