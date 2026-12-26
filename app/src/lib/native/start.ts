import { App } from '@capacitor/app';
import { setSource } from '../position/live';
import { nativeSource } from './position';
import { nativeTrackSource } from './track-source';
import { initTrack } from '../track/recorder';
import { configurePacks, checkPack } from '../map/packs';
import { PACKS } from '../map/imagery';
import { nativePackFs } from './pack-fs';
import { base } from '$app/paths';
import { configureRegionPacks, checkRegionPack, findLeftoverPacks, refreshManifest } from '../map/region-packs';
import { parseManifest, TILE_MANIFEST_URL } from '../map/tile-manifest';
import { archivesFound } from '../map/tiles';
import { goto } from '$app/navigation';
import { watchOpenedFiles } from './opened-file';
import { importOpened } from '../tracks/opened';
import { pathForLink } from './links';

let backListener: { remove: () => Promise<void> } | null = null;

/** Draws the page under the system bars, so the safe-area insets in app.css have a value. */
function coverTheScreen(): void {
	const meta = document.querySelector('meta[name="viewport"]');
	const content = meta?.getAttribute('content') ?? '';
	if (meta && !/viewport-fit=cover/.test(content)) {
		meta.setAttribute('content', `${content}${content ? ', ' : ''}viewport-fit=cover`);
	}
}

/**
 * Downloaded region maps are found and served from the phone; then, if there is signal, the
 * site is asked whether any has a newer map. Nothing is ever downloaded here.
 */
async function findRegionMaps(): Promise<void> {
	const json = (url: string) => async () => (await fetch(url, { cache: 'no-store' })).json() as Promise<unknown>;
	const builtIn = parseManifest(await json(`${base}/data/tile-regions.json`)().catch(() => null)) ?? { regions: [] };
	configureRegionPacks(nativePackFs, builtIn, json(TILE_MANIFEST_URL));
	await Promise.all(builtIn.regions.map((r) => checkRegionPack(r.id).catch(() => {})));
	// Maps have been waiting for this (tiles.ts): a downloaded region is read from the phone.
	archivesFound();
	await refreshManifest();
	// After the site's list, so a region it still offers is not taken for a leftover.
	await findLeftoverPacks().catch(() => {});
}

let linkListener: { remove: () => Promise<void> } | null = null;

/**
 * An invite link tapped outside the app opens it here, either as the launch address (app was
 * closed) or as an appUrlOpen (app was running). Android can report a cold start's link both
 * ways, so an event that repeats the launch address within the first two seconds is that echo
 * and is not followed a second time; after that, every link is followed.
 */
async function followInviteLinks(): Promise<void> {
	const started = Date.now();
	let launched: string | null = null;
	let ready = false;
	const early: string[] = [];
	const follow = (url: string) => {
		const path = pathForLink(url);
		if (path) void goto(`${base}${path}`);
	};
	const event = (url: string) => {
		if (url === launched) {
			launched = null;
			if (Date.now() - started < 2000) return;
		}
		follow(url);
	};
	await linkListener?.remove();
	// Listening first loses no link; events that come before the launch address is known wait for it,
	// so a cold start's one link cannot be followed as both.
	linkListener = await App.addListener('appUrlOpen', ({ url }) => (ready ? event(url) : void early.push(url)));
	const launch = await App.getLaunchUrl().catch(() => undefined);
	if (launch?.url && pathForLink(launch.url)) {
		launched = launch.url;
		follow(launch.url);
	}
	ready = true;
	for (const url of early) event(url);
}

/** What the Android app sets up as it starts. Loaded only there, so the website bundles none of it. */
export async function startNative(): Promise<void> {
	setSource(nativeSource);
	coverTheScreen();
	// Before anything else can fail: a track that was recording when Android killed the app
	// carries on from here.
	void initTrack(nativeTrackSource).catch((e) => console.warn('track: could not resume', e));
	// Downloaded satellite packs are found and served; nothing is ever downloaded here.
	configurePacks(nativePackFs);
	for (const id of Object.keys(PACKS)) void checkPack(id).catch(() => {});
	void findRegionMaps();
	// A GPX file opened or shared from another app becomes a track in My tracks.
	void watchOpenedFiles((file) => void importOpened(file, goto)).catch(() => {});
	void followInviteLinks().catch(() => {});
	await backListener?.remove();
	// The query counts: a purpose (?for=) and an entered area (?area=) are the home page's query,
	// so by pathname alone Back would put the app away with either still on. The app always opens
	// at its start page (no deep links); if it ever opened at an address with a query, that address
	// is the first page, and Back there puts the app away like anywhere else it opened.
	const address = () => location.pathname + location.search;
	const firstPage = address();
	backListener = await App.addListener('backButton', ({ canGoBack }) => {
		// Back goes up the page history; at the first page it puts the app away, as phone apps do,
		// rather than exiting it (an exit would end an active hike's session). The WebView's own
		// canGoBack stays false for pages SvelteKit reached with pushState (measured on API 36), so
		// being anywhere but the first page counts as history too.
		// Something open on the page (the search, a card, the menu, Layers) takes the press first, as a phone's Back does.
		if (!window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }))) return;
		if (canGoBack || address() !== firstPage) history.back();
		else void App.minimizeApp();
	});
}
