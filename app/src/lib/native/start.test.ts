import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@capacitor/geolocation', () => ({ Geolocation: {} }));
const setSource = vi.hoisted(() => vi.fn());
vi.mock('../position/live', () => ({ setSource }));
const app = vi.hoisted(() => ({
	handler: null as null | ((e: { canGoBack: boolean }) => void),
	urlHandler: null as null | ((e: { url: string }) => void),
	addListener: vi.fn(),
	minimizeApp: vi.fn(),
	exitApp: vi.fn(),
	getLaunchUrl: vi.fn()
}));
vi.mock('@capacitor/app', () => ({
	App: {
		addListener: app.addListener,
		minimizeApp: app.minimizeApp,
		exitApp: app.exitApp,
		getLaunchUrl: app.getLaunchUrl
	}
}));
const nav = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);

const regionPacks = vi.hoisted(() => ({
	configureRegionPacks: vi.fn(),
	checkRegionPack: vi.fn(async () => {}),
	refreshManifest: vi.fn(async () => {}),
	findLeftoverPacks: vi.fn(async () => {})
}));
vi.mock('../map/region-packs', () => regionPacks);
const tiles = vi.hoisted(() => ({ archivesFound: vi.fn(), registerArchive: vi.fn(), unregisterArchive: vi.fn() }));
vi.mock('../map/tiles', () => tiles);

import { nativeSource } from './position';
import { startNative } from './start';

beforeEach(() => {
	app.handler = null;
	app.urlHandler = null;
	nav.goto.mockClear();
	app.getLaunchUrl.mockReset().mockResolvedValue(undefined);
	app.addListener.mockReset().mockImplementation(async (name: string, h: (e: never) => void) => {
		if (name === 'backButton') app.handler = h as never;
		if (name === 'appUrlOpen') app.urlHandler = h as never;
		return { remove: async () => {} };
	});
	app.minimizeApp.mockReset();
	app.exitApp.mockReset();
	document.head.innerHTML = '<meta name="viewport" content="width=device-width, initial-scale=1">';
});
afterEach(() => vi.restoreAllMocks());

it("startNative makes live position use the phone's own location", async () => {
	await startNative();
	expect(setSource).toHaveBeenCalledWith(nativeSource);
});

it('back closes something open on the page first, and goes nowhere', async () => {
	const back = vi.spyOn(history, 'back').mockImplementation(() => {});
	const use = (e: Event) => e.preventDefault();
	window.addEventListener('kaapspoor:back', use);
	await startNative();
	app.handler!({ canGoBack: true });
	window.removeEventListener('kaapspoor:back', use);
	expect(back).not.toHaveBeenCalled();
	expect(app.minimizeApp).not.toHaveBeenCalled();
});

it('back with history goes back a page', async () => {
	const back = vi.spyOn(history, 'back').mockImplementation(() => {});
	await startNative();
	app.handler!({ canGoBack: true });
	expect(back).toHaveBeenCalledOnce();
	expect(app.minimizeApp).not.toHaveBeenCalled();
});

it("back on a later page goes back even when the WebView says it can't", async () => {
	const back = vi.spyOn(history, 'back').mockImplementation(() => {});
	history.pushState({}, '', '/route/x');
	await startNative();
	history.pushState({}, '', '/route/y');
	app.handler!({ canGoBack: false });
	expect(back).toHaveBeenCalledOnce();
	history.pushState({}, '', '/');
});

// A purpose and an entered area live in the query of the home page, so they share its pathname.
it.each(['/?for=scrambles', '/?area=table-mountain', '/?area=table-mountain&for=scrambles&grades=3-4'])(
	'back at %s on the first page steps out of it even when the WebView says it cannot',
	async (address) => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		history.replaceState({}, '', '/');
		await startNative();
		history.pushState({}, '', address);
		app.handler!({ canGoBack: false });
		expect(back).toHaveBeenCalledOnce();
		expect(app.minimizeApp).not.toHaveBeenCalled();
		history.replaceState({}, '', '/');
	}
);

it('back out at the first address again, purpose and area gone, puts the app away', async () => {
	const back = vi.spyOn(history, 'back').mockImplementation(() => {});
	history.replaceState({}, '', '/');
	await startNative();
	history.pushState({}, '', '/?for=scrambles');
	history.replaceState({}, '', '/');
	app.handler!({ canGoBack: false });
	expect(back).not.toHaveBeenCalled();
	expect(app.minimizeApp).toHaveBeenCalledOnce();
});

it('a first address that carries a query is the first page: back there puts the app away', async () => {
	const back = vi.spyOn(history, 'back').mockImplementation(() => {});
	history.replaceState({}, '', '/?for=scrambles');
	await startNative();
	app.handler!({ canGoBack: false });
	expect(back).not.toHaveBeenCalled();
	expect(app.minimizeApp).toHaveBeenCalledOnce();
	history.pushState({}, '', '/');
	app.handler!({ canGoBack: false });
	expect(back).toHaveBeenCalledOnce();
	history.replaceState({}, '', '/');
});

it('back with no history sends the app to the background, never exits it', async () => {
	const back = vi.spyOn(history, 'back').mockImplementation(() => {});
	await startNative();
	app.handler!({ canGoBack: false });
	expect(app.minimizeApp).toHaveBeenCalledOnce();
	expect(app.exitApp).not.toHaveBeenCalled();
	expect(back).not.toHaveBeenCalled();
});

it('the viewport meta gains viewport-fit=cover, once', async () => {
	await startNative();
	await startNative();
	const content = document.querySelector('meta[name="viewport"]')!.getAttribute('content')!;
	expect(content).toContain('width=device-width');
	expect(content.match(/viewport-fit=cover/g)).toHaveLength(1);
});

const BUNDLED = {
	regions: [
		{
			id: 'hex-river', bytes: 4, version: 'v1',
			files: ['trails', 'contours', 'hillshade', 'terrain'].map((name) => ({ name, bytes: 1, sha256: 'a' }))
		}
	]
};

it('startNative looks for every downloaded region, then asks the site what is newer', async () => {
	regionPacks.configureRegionPacks.mockClear();
	regionPacks.checkRegionPack.mockClear();
	regionPacks.refreshManifest.mockClear();
	vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(BUNDLED))));
	await startNative();
	await vi.waitFor(() => expect(regionPacks.refreshManifest).toHaveBeenCalled());
	// Maps of regions no longer listed are looked for last, once the site has said what it offers.
	await vi.waitFor(() => expect(regionPacks.findLeftoverPacks).toHaveBeenCalled());
	expect(regionPacks.findLeftoverPacks.mock.invocationCallOrder[0]).toBeGreaterThan(regionPacks.refreshManifest.mock.invocationCallOrder[0]);
	// Maps wait for this before their first read, so a downloaded region is never read from the site.
	expect(tiles.archivesFound).toHaveBeenCalled();
	expect(regionPacks.configureRegionPacks.mock.calls[0][1]).toEqual(BUNDLED);
	expect(regionPacks.checkRegionPack.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual(['hex-river']);
	vi.unstubAllGlobals();
});

it('startNative carries on when the built-in region list cannot be read', async () => {
	regionPacks.configureRegionPacks.mockClear();
	vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('nope'); }));
	await expect(startNative()).resolves.toBeUndefined();
	await vi.waitFor(() => expect(regionPacks.configureRegionPacks).toHaveBeenCalled());
	expect(regionPacks.configureRegionPacks.mock.calls[0][1]).toEqual({ regions: [] });
	vi.unstubAllGlobals();
});

const LINK = 'https://spoorsny.app/f#t=abcDEF123_-abcDEF123_-abcDEF123_-';

it('an invite link tapped while the app runs opens the invite page', async () => {
	await startNative();
	await vi.waitFor(() => expect(app.urlHandler).not.toBeNull());
	app.urlHandler!({ url: LINK });
	expect(nav.goto).toHaveBeenCalledTimes(1);
	expect(nav.goto).toHaveBeenCalledWith('/f#t=abcDEF123_-abcDEF123_-abcDEF123_-');
});

it('the link that launched the app opens the invite page, once even if appUrlOpen repeats it', async () => {
	app.getLaunchUrl.mockResolvedValue({ url: LINK });
	await startNative();
	await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledTimes(1));
	app.urlHandler!({ url: LINK });
	expect(nav.goto).toHaveBeenCalledTimes(1);
});

it('any other address, at launch or while running, goes nowhere', async () => {
	app.getLaunchUrl.mockResolvedValue({ url: 'https://evil.example/f#t=abcDEF123_-abcDEF123_-abcDEF123_-' });
	await startNative();
	await vi.waitFor(() => expect(app.urlHandler).not.toBeNull());
	app.urlHandler!({ url: 'https://spoorsny.app/account' });
	await new Promise((r) => setTimeout(r, 10));
	expect(nav.goto).not.toHaveBeenCalled();
});

it('theSameLinkTappedAgainLaterIsFollowed', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	try {
		app.getLaunchUrl.mockResolvedValue({ url: LINK });
		await startNative();
		await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledTimes(1));
		// Capacitor never echoed it; the first later tap of the same link still counts.
		vi.setSystemTime(Date.now() + 5000);
		app.urlHandler!({ url: LINK });
		expect(nav.goto).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});

it('aLaunchLinkEchoedAsAnEventNavigatesOnce', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	try {
		let release!: (v: { url: string }) => void;
		app.getLaunchUrl.mockReturnValue(new Promise((r) => (release = r)));
		await startNative();
		await vi.waitFor(() => expect(app.urlHandler).not.toBeNull());
		// The echo arrives before getLaunchUrl has answered.
		app.urlHandler!({ url: LINK });
		release({ url: LINK });
		await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledTimes(1));
		await new Promise((r) => setTimeout(r, 10));
		expect(nav.goto).toHaveBeenCalledTimes(1);
	} finally {
		vi.useRealTimers();
	}
});
