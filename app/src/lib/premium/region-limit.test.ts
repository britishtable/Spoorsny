import { get, writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PackFs } from '$lib/map/packs';
import { tileFileUrl, type TileManifest } from '$lib/map/tile-manifest';
import type { PremiumAnswer } from './entitlement';
import { decide, mayDownload, type Decision, type FreshAnswer, type LimitState } from './region-limit';

const registerArchive = vi.hoisted(() => vi.fn());
const unregisterArchive = vi.hoisted(() => vi.fn());
vi.mock('$lib/map/tiles', () => ({ registerArchive, unregisterArchive }));
const rec = vi.hoisted(() => ({ track: null as unknown as import('svelte/store').Writable<{ recording: boolean; points: unknown[]; problem: null; ready?: boolean }> }));
vi.mock('$lib/track/recorder', async () => {
	const { writable } = await import('svelte/store');
	rec.track = writable({ recording: false, points: [] as unknown[], problem: null, ready: true });
	return { trackState: rec.track };
});

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2027-03-14T08:00:00Z');
const at = (days: number) => new Date(NOW + days * DAY).toISOString();

describe('decide', () => {
	const fresh = (over: Partial<FreshAnswer> = {}): FreshAnswer =>
		({ owner: 'u1', limit: true, premium: false, endedAt: null, freeGroup: 'cape-town', changeFrom: null, ...over });
	const three = ['cape-town', 'cederberg', 'hex-river'];

	it('no limit, or Premium: nothing is paused and no date runs', () => {
		const paused = decide(decide(null, fresh(), NOW, three), fresh(), NOW + 8 * DAY, three);
		expect(paused.pausedGroups).toEqual(['cederberg', 'hex-river']);
		for (const a of [fresh({ limit: false }), fresh({ premium: true })]) {
			expect(decide(paused, a, NOW + 9 * DAY, three)).toMatchObject({ pausedGroups: [], dates: {}, endedAt: null, askWhichToKeep: false });
		}
	});

	it('pauses the others 7 days after Premium ended, by the date the server gave, and never the free one', () => {
		const ended = fresh({ endedAt: at(-3) });
		const first = decide(null, ended, NOW, three);
		expect(first).toMatchObject({ pausedGroups: [], dates: { cederberg: at(4), 'hex-river': at(4) }, endedAt: at(-3) });
		expect(decide(first, ended, NOW + 4 * DAY - 1, three).pausedGroups).toEqual([]);
		expect(decide(first, ended, NOW + 4 * DAY, three).pausedGroups).toEqual(['cederberg', 'hex-river']);
	});

	it('Premium ended long before the phone hears of the limit: 7 days from that first answer', () => {
		const ended = fresh({ endedAt: at(-40) });
		const first = decide(null, ended, NOW, three);
		expect(first).toMatchObject({ pausedGroups: [], dates: { cederberg: at(7), 'hex-river': at(7) }, endedAt: at(-40) });
		expect(decide(first, ended, NOW + 6 * DAY, three).pausedGroups).toEqual([]);
		expect(decide(first, ended, NOW + 7 * DAY, three).pausedGroups).toHaveLength(2);
	});

	it('the first date heard for a lapse stands until Premium is back', () => {
		const first = decide(null, fresh({ endedAt: at(0) }), NOW, three);
		const moved = decide(first, fresh({ endedAt: at(-20) }), NOW + DAY, three);
		expect(moved).toMatchObject({ pausedGroups: [], dates: { cederberg: at(7), 'hex-river': at(7) }, endedAt: at(0) });
		const back = decide(moved, fresh({ premium: true }), NOW + 2 * DAY, three);
		expect(decide(back, fresh({ endedAt: at(30) }), NOW + 30 * DAY, three)).toMatchObject({ dates: { cederberg: at(37), 'hex-river': at(37) }, endedAt: at(30), pausedGroups: [] });
	});

	it('several regions, never premium, none chosen: 7 days, then the question, and nothing paused until it is answered', () => {
		const a = fresh({ freeGroup: null });
		const first = decide(null, a, NOW, three);
		expect(first).toMatchObject({ pausedGroups: [], dates: { 'cape-town': at(7), cederberg: at(7), 'hex-river': at(7) }, askWhichToKeep: false, freeGroup: null });
		const later = decide(first, a, NOW + 7 * DAY, three);
		expect(later).toMatchObject({ pausedGroups: [], askWhichToKeep: true });
		expect(decide(later, fresh({ freeGroup: 'hex-river' }), NOW + 7 * DAY, three)).toMatchObject({ pausedGroups: ['cape-town', 'cederberg'], askWhichToKeep: false });
	});

	it('the only map on the phone becomes the free one', () => {
		expect(decide(null, fresh({ freeGroup: null }), NOW, ['cederberg'])).toMatchObject({ freeGroup: 'cederberg', dates: {}, pausedGroups: [] });
	});

	it("the account's free region wins over the phone's, whose map pauses after 7 days", () => {
		const phone = decide(null, fresh({ freeGroup: 'cederberg' }), NOW, ['cederberg']);
		const account = decide(phone, fresh({ changeFrom: at(20) }), NOW + DAY, ['cederberg']);
		expect(account).toMatchObject({ freeGroup: 'cape-town', changeFrom: at(20), pausedGroups: [], dates: { cederberg: at(8) } });
		expect(decide(account, fresh(), NOW + 8 * DAY, ['cederberg']).pausedGroups).toEqual(['cederberg']);
	});

	it('a map that falls beyond the free one later has 7 days of its own, and the others keep their date', () => {
		const old = decide(null, fresh(), NOW, three);
		const over = decide(old, fresh(), NOW + 10 * DAY, three);
		expect(over.pausedGroups).toEqual(['cederberg', 'hex-river']);
		// Changed on another phone: this phone's Cape Town map is beyond it from now.
		const moved = fresh({ freeGroup: 'cederberg' });
		const first = decide(over, moved, NOW + 11 * DAY, three);
		expect(first.pausedGroups).toEqual(['hex-river']);
		expect(decide(first, moved, NOW + 18 * DAY - 1, three).pausedGroups).toEqual(['hex-river']);
		expect(decide(first, moved, NOW + 18 * DAY, three).pausedGroups).toEqual(['cape-town', 'hex-river']);
	});

	it('the same where Premium ended only days before the free map was changed elsewhere', () => {
		const a = fresh({ endedAt: at(-3) });
		const one = decide(null, a, NOW, ['cape-town']);
		const moved = { ...a, freeGroup: 'cederberg' };
		const first = decide(one, moved, NOW + DAY, ['cape-town']);
		expect(decide(first, moved, NOW + 8 * DAY - 1, ['cape-town']).pausedGroups).toEqual([]);
		expect(decide(first, moved, NOW + 8 * DAY, ['cape-town']).pausedGroups).toEqual(['cape-town']);
	});

	it('another free map, chosen on this phone: the old one pauses at once, but never a map still in its first days', () => {
		const one = decide(null, fresh(), NOW, ['cape-town']);
		const swap = fresh({ freeGroup: 'cederberg', replaces: 'cape-town' });
		expect(decide(one, swap, NOW, ['cape-town'])).toMatchObject({ pausedGroups: ['cape-town'], dates: { 'cape-town': at(0) } });
		expect(decide(null, swap, NOW, three)).toMatchObject({ pausedGroups: [], dates: { 'cape-town': at(7), 'hex-river': at(7) } });
	});
});

describe('mayDownload', () => {
	const s = (over: Partial<LimitState> = {}): LimitState =>
		({ limit: true, premium: false, freeGroup: 'drakensberg', pausedGroups: [], groupsOnPhone: ['drakensberg'], ...over });
	it('everything with no limit, or with Premium', () => {
		expect(mayDownload('cederberg', s({ limit: false }))).toBe('yes');
		expect(mayDownload('cederberg', s({ premium: true }))).toBe('yes');
	});
	it('the free group, either half; another opens the sheet', () => {
		expect(mayDownload('drakensberg', s())).toBe('yes');
		expect(mayDownload('cederberg', s())).toBe('sheet');
	});
	it('the first region of all, and not a second one', () => {
		expect(mayDownload('cederberg', s({ freeGroup: null, groupsOnPhone: [] }))).toBe('yes');
		expect(mayDownload('cederberg', s({ freeGroup: null, groupsOnPhone: ['hex-river'] }))).toBe('sheet');
	});
	it('a map that still works can be updated, and a paused one cannot', () => {
		const both = ['drakensberg', 'cederberg'];
		expect(mayDownload('cederberg', s({ groupsOnPhone: both }))).toBe('yes');
		expect(mayDownload('cederberg', s({ groupsOnPhone: both, pausedGroups: ['cederberg'] }))).toBe('sheet');
	});
});

describe('on the phone', () => {
	const NAMES = ['trails', 'contours', 'hillshade', 'terrain'] as const;
	const IDS = ['cape-town', 'cederberg', 'drakensberg-north', 'drakensberg-south'];
	const LIST: TileManifest = {
		regions: IDS.map((id) => ({ id, version: 'v1', bytes: 4, files: NAMES.map((name) => ({ name, bytes: 1, sha256: 'a'.repeat(64) })) }))
	};
	let files: Map<string, string | number>;
	let downloads: string[];
	let failDownloads: boolean;
	let removed: string[];
	const fs: PackFs = {
		exists: async (p) => (files.has(p) ? `file://${p}` : null),
		size: async (p) => (files.has(p) ? 1 : null),
		download: async (url, path) => {
			if (failDownloads) throw new Error('connection lost');
			downloads.push(url); files.set(path, 1); return path;
		},
		remove: async (p) => void files.delete(p),
		toUrl: (u) => u,
		readText: async (p) => { const v = files.get(p); return typeof v === 'string' ? v : null; },
		writeText: async (p, t) => void files.set(p, t),
		removeDir: async (d) => { for (const k of [...files.keys()]) if (k.startsWith(`${d}/`)) { files.delete(k); removed.push(k); } },
		listDir: async () => [],
		moveDir: async (a, b) => { for (const k of [...files.keys()]) if (k.startsWith(`${a}/`)) { files.set(b + k.slice(a.length), files.get(k)!); files.delete(k); } }
	};
	const have = (...ids: string[]) => {
		for (const id of ids) {
			for (const n of NAMES) files.set(`packs/map-${id}/${n}.pmtiles`, 1);
			files.set(`packs/map-${id}/pack.json`, JSON.stringify({ version: 'v1', bytes: 4 }));
		}
	};

	let session: typeof import('$lib/account/session');
	let ent: typeof import('./entitlement');
	let lim: typeof import('./region-limit');
	let packs: typeof import('$lib/map/region-packs');
	let answer: () => Response;
	let mode: () => Response;
	let put: (group: string) => Response;
	let puts: string[];
	let stop: () => void;
	const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
	const account = (over: Partial<PremiumAnswer> = {}): PremiumAnswer => ({
		premium: false, until: null, state: null, plan: null, source: null, willRenew: false, trial: false, graceEndsAt: null, canBuy: true,
		foundingTester: false, trialAvailable: true, playAvailable: true, testerPrice: false, periodEnd: null, freeRegionGroup: 'cape-town',
		freeRegionChangeFrom: null, limits: { photosPerHike: 20, photoBytes: 1 }, asOf: new Date().toISOString(), regionLimit: true, endedAt: null, ...over
	});
	const offline = () => { throw new TypeError('offline'); };
	const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
	const status = (id: string) => get(packs.regionPacks)[id]?.status;
	const registered = (id: string) => registerArchive.mock.calls.some((c) => c[0] === tileFileUrl('trails', id));
	const decision = (): Decision => JSON.parse(localStorage.getItem(lim.DECISION_KEY) ?? 'null');

	/** The app starts: its modules are new, what is on the phone is not. */
	async function open(user: string | null) {
		stop?.();
		vi.resetModules();
		registerArchive.mockClear();
		unregisterArchive.mockClear();
		session = await import('$lib/account/session');
		ent = await import('./entitlement');
		lim = await import('./region-limit');
		packs = await import('$lib/map/region-packs');
		const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = input instanceof Request ? input : new Request(input, init);
			const p = new URL(req.url).pathname;
			if (p === '/api/v1/me/premium') return answer();
			if (p === '/api/v1/premium/mode') return mode();
			if (p === '/api/v1/me/premium/free-region') { const { group } = await req.json(); puts.push(group); return put(group); }
			return new Response(null, { status: 404 });
		}) as typeof fetch;
		session.configureSession({ storage: store, fetch: f, baseUrl: 'http://srv' });
		const stopPremium = ent.startPremium();
		if (user) signIn(user);
		packs.configureRegionPacks(fs, LIST);
		for (const r of LIST.regions) await packs.checkRegionPack(r.id);
		await settle();
		stop = () => { stopPremium(); lim.connectRegionLimit(writable(null))(); };
	}
	let saved: import('$lib/account/session').StoredSession | null;
	const store = { load: () => saved, save: (s: NonNullable<typeof saved>) => { saved = s; }, clear: () => { saved = null; } };
	function signIn(id: string) {
		saved = { accessToken: 'a', accessExpiresAt: new Date(NOW + 400 * DAY).toISOString(), refreshToken: 'r', user: { id, displayName: 'T', initials: 'T', role: 'USER' } };
		session.restoreSession();
	}
	const ask = async () => { await ent.refreshPremium(); await settle(); };
	const later = (days: number) => vi.setSystemTime(NOW + days * DAY);
	const track = (over: object) => rec.track.set({ recording: false, points: [], problem: null, ready: true, ...over });

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'], now: NOW });
		localStorage.clear();
		files = new Map(); downloads = []; removed = []; puts = []; saved = null; failDownloads = false;
		answer = () => json(account());
		mode = () => json({ limit: true });
		put = (group) => json(account({ freeRegionGroup: group, freeRegionChangeFrom: new Date(Date.now() + 30 * DAY).toISOString() }));
		rec.track?.set({ recording: false, points: [], problem: null, ready: true });
	});
	afterEach(() => { stop?.(); vi.useRealTimers(); });

	/** Two maps; Premium ended today; then the app hears so again after the 7 days. */
	async function lapsed() {
		have('cape-town', 'cederberg');
		answer = () => json(account({ endedAt: at(0) }));
		await open('u1');
		expect(status('cederberg')).toBe('ready');
		later(8);
		await ask();
	}

	it('after 7 days a map beyond the free one is paused: let go of, its files kept, and still so after a restart', async () => {
		await lapsed();
		expect(status('cederberg')).toBe('paused');
		expect(status('cape-town')).toBe('ready');
		expect(unregisterArchive).toHaveBeenCalledWith(tileFileUrl('trails', 'cederberg'));
		answer = offline;
		await open('u1');
		expect(status('cederberg')).toBe('paused');
		expect(registered('cederberg')).toBe(false);
		expect(registered('cape-town')).toBe(true);
		expect(files.has('packs/map-cederberg/terrain.pmtiles')).toBe(true);
		expect(removed).toEqual([]);
	});

	it('Premium again: the paused map is in use at once, with nothing downloaded', async () => {
		await lapsed();
		registerArchive.mockClear();
		answer = () => json(account({ premium: true }));
		await ask();
		expect(status('cederberg')).toBe('ready');
		expect(registered('cederberg')).toBe(true);
		expect(downloads).toEqual([]);
	});

	it('no signal or a server error after Premium ended: nothing changes, however long', async () => {
		have('cape-town', 'cederberg');
		answer = () => json(account({ endedAt: at(0) }));
		await open('u1');
		const before = decision();
		later(60);
		for (const bad of [offline, () => json({}, 500), () => json({}, 401)]) {
			answer = bad;
			await ask();
			expect(decision()).toEqual(before);
			expect(status('cederberg')).toBe('ready');
		}
		await open('u1');
		expect(status('cederberg')).toBe('ready');
	});

	it('an answer during a recording waits until the hike is saved', async () => {
		have('cape-town', 'cederberg');
		answer = () => json(account({ endedAt: at(0) }));
		await open('u1');
		const before = decision();
		track({ recording: true, points: [{}] });
		later(8);
		await ask();
		expect(decision()).toEqual(before);
		// Paused for lunch: the hike is not over.
		track({ points: [{}] });
		await settle();
		expect(status('cederberg')).toBe('ready');
		track({});
		await settle();
		expect(status('cederberg')).toBe('paused');
	});

	it('Premium back during a recording, before its first point: the paused map comes back when it is over', async () => {
		await lapsed();
		track({ recording: true });
		answer = () => json(account({ premium: true }));
		await ask();
		expect(status('cederberg')).toBe('paused');
		track({});
		await settle();
		expect(status('cederberg')).toBe('ready');
	});

	it('a recorder that has not been read is not taken to be idle', async () => {
		track({ ready: false });
		have('cape-town', 'cederberg');
		await open('u1');
		expect(decision()).toBeNull();
		track({});
		expect(decision()).not.toBeNull();
	});

	it('the limit off on the server, missing from the answer, or never heard of: no limit at all', async () => {
		have('cape-town', 'cederberg');
		for (const a of [() => json(account({ regionLimit: false })), () => json(account({ regionLimit: undefined })), () => json(account({ regionLimit: null })), offline]) {
			answer = a;
			localStorage.clear();
			later(0);
			await open('u1');
			later(30);
			await ask();
			expect(lim.mayDownloadRegion('drakensberg-north')).toBe('yes');
			expect(status('cederberg')).toBe('ready');
		}
		for (const m of [() => json({ limit: false }), () => json({}, 500), offline]) {
			mode = m;
			localStorage.clear();
			saved = null;
			await open(null);
			expect(lim.mayDownloadRegion('drakensberg-north')).toBe('yes');
		}
	});

	it('downloadRegionPack refuses a second region and downloads nothing; the other half of a pair is allowed', async () => {
		answer = () => json(account({ freeRegionGroup: 'drakensberg' }));
		have('drakensberg-north');
		await open('u1');
		expect(await packs.downloadRegionPack('cederberg')).toBe('sheet');
		expect(downloads).toEqual([]);
		expect(status('cederberg')).toBe('absent');
		expect(await packs.downloadRegionPack('drakensberg-south')).toBe('tried');
		expect(status('drakensberg-south')).toBe('ready');
		expect(get(lim.regionLimit).groupsOnPhone).toEqual(['drakensberg']);
	});

	it('Premium bought elsewhere a moment ago: the tap asks, and downloads', async () => {
		have('cape-town');
		await open('u1');
		answer = () => json(account({ premium: true }));
		expect(await packs.downloadRegionPack('cederberg')).toBe('tried');
		expect(status('cederberg')).toBe('ready');
	});

	it("the first download becomes the account's free map, but not when it failed", async () => {
		answer = () => json(account({ freeRegionGroup: null }));
		await open('u1');
		failDownloads = true;
		await packs.downloadRegionPack('cederberg');
		expect(puts).toEqual([]);
		failDownloads = false;
		await packs.downloadRegionPack('cederberg');
		expect(puts).toEqual(['cederberg']);
		expect(get(lim.regionLimit).freeGroup).toBe('cederberg');
		expect(await packs.downloadRegionPack('cape-town')).toBe('sheet');
	});

	it('another phone chose first: the sheet, and nothing downloaded', async () => {
		answer = () => json(account({ freeRegionGroup: null }));
		await open('u1');
		answer = () => json(account({ freeRegionGroup: 'cape-town' }));
		expect(await packs.downloadRegionPack('cederberg')).toBe('sheet');
		expect(downloads).toEqual([]);
	});

	it("two phones at once: the loser takes the account's choice, and its own map has 7 days", async () => {
		answer = () => json(account({ freeRegionGroup: null }));
		put = () => json({ detail: 'x', premium: account({ freeRegionGroup: 'cape-town', freeRegionChangeFrom: at(30) }) }, 409);
		await open('u1');
		await packs.downloadRegionPack('cederberg');
		await settle();
		expect(get(lim.regionLimit)).toMatchObject({ freeGroup: 'cape-town', changeFrom: at(30), pausedGroups: [], stayUntil: at(7) });
		expect(status('cederberg')).toBe('ready');
	});

	it('signed out: the first download is the free map, kept on the phone; signing in gives it to an account with none', async () => {
		await open(null);
		await packs.downloadRegionPack('cederberg');
		expect(get(lim.regionLimit)).toMatchObject({ freeGroup: 'cederberg', changeFrom: at(30) });
		expect(await packs.downloadRegionPack('cape-town')).toBe('sheet');
		answer = () => json(account({ freeRegionGroup: null }));
		signIn('u1');
		await settle();
		expect(puts).toEqual(['cederberg']);
	});

	it("signed out, then in to an account with another free region: the account's wins, the phone's pauses after 7 days, files kept", async () => {
		await open(null);
		await packs.downloadRegionPack('cederberg');
		signIn('u1');
		await settle();
		expect(get(lim.regionLimit)).toMatchObject({ freeGroup: 'cape-town', stayUntil: at(7) });
		expect(status('cederberg')).toBe('ready');
		expect(puts).toEqual([]);
		later(7);
		await ask();
		expect(status('cederberg')).toBe('paused');
		expect(files.has('packs/map-cederberg/terrain.pmtiles')).toBe(true);
	});

	it('signing out pauses nothing, though the 7 days are over and the limit is on; the next answer for an account does', async () => {
		have('cape-town', 'cederberg');
		answer = () => json(account({ endedAt: at(0) }));
		await open('u1');
		later(20);
		await session.signOut();
		await settle();
		document.dispatchEvent(new Event('visibilitychange'));
		later(21);
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		expect(status('cederberg')).toBe('ready');
		expect(get(lim.pausedGroups)).toEqual([]);
		await open(null);
		expect(status('cederberg')).toBe('ready');
		signIn('u1');
		await settle();
		expect(status('cederberg')).toBe('paused');
	});

	it('signing out un-pauses nothing, whatever the server says of a phone that is signed out', async () => {
		await lapsed();
		mode = () => json({ limit: false });
		await session.signOut();
		await settle();
		expect(status('cederberg')).toBe('paused');
		await open(null);
		expect(status('cederberg')).toBe('paused');
	});

	it("signed out, the account's limit is not the phone's: none until the server says so, asked at once and at start-up", async () => {
		have('cape-town');
		// A tester, with Premium that has no end.
		answer = () => json(account({ premium: true }));
		await open('u1');
		let asked = 0;
		mode = () => { asked++; return json({ limit: false }); };
		await session.signOut();
		expect(lim.mayDownloadRegion('cederberg')).toBe('yes');
		await settle();
		expect(asked).toBe(1);
		expect(lim.mayDownloadRegion('cederberg')).toBe('yes');
		await open(null);
		expect(asked).toBe(2);
		expect(await packs.downloadRegionPack('cederberg')).toBe('tried');
		expect(status('cederberg')).toBe('ready');

		mode = () => json({ limit: true });
		await open(null);
		expect(lim.mayDownloadRegion('drakensberg-north')).toBe('sheet');
		mode = offline;
		await open(null);
		expect(lim.mayDownloadRegion('drakensberg-north')).toBe('yes');
	});

	it('an answer asked for before signing in says nothing of the next time the phone is signed out', async () => {
		have('cape-town');
		await open(null);
		expect(lim.mayDownloadRegion('cederberg')).toBe('sheet');
		signIn('u1');
		await settle();
		mode = offline;
		await session.signOut();
		await settle();
		expect(lim.mayDownloadRegion('cederberg')).toBe('yes');
	});

	it('a paused map deleted and downloaded again while signed out stays in use', async () => {
		await lapsed();
		mode = () => json({ limit: false });
		await session.signOut();
		await settle();
		await packs.deleteRegionPack('cederberg');
		await packs.downloadRegionPack('cederberg');
		await open(null);
		expect(status('cederberg')).toBe('ready');
	});

	it('a stored sign-in that is slow to be read is not a phone that is signed out', async () => {
		have('cape-town', 'cederberg');
		await open('u1');
		const before = decision();
		await open(null);
		expect(decision()).toEqual(before);
	});

	it("the 7 days go by the server's clock, not the phone's", async () => {
		have('cape-town', 'cederberg');
		answer = () => json(account({ endedAt: at(0), asOf: at(1) }));
		await open('u1');
		later(300);
		await ask();
		expect(status('cederberg')).toBe('ready');
		later(-300);
		answer = () => json(account({ endedAt: at(0), asOf: at(7) }));
		await ask();
		expect(status('cederberg')).toBe('paused');
	});

	it('making another the free map: ok, refused with the date, or failed with nothing changed', async () => {
		have('cape-town');
		await open('u1');
		put = offline;
		expect(await lim.makeFreeGroup('cederberg')).toEqual({ result: 'failed' });
		expect(status('cape-town')).toBe('ready');
		put = () => json({ premium: account({ freeRegionChangeFrom: at(12) }) }, 409);
		expect(await lim.makeFreeGroup('cederberg')).toEqual({ result: 'refused', freeGroup: 'cape-town', changeFrom: at(12) });
		put = (g) => json(account({ freeRegionGroup: g, freeRegionChangeFrom: at(30) }));
		expect(await lim.makeFreeGroup('cederberg')).toEqual({ result: 'ok' });
		expect(get(lim.regionLimit)).toMatchObject({ freeGroup: 'cederberg', changeFrom: at(30), pausedGroups: ['cape-town'] });
		expect(status('cape-town')).toBe('paused');
	});

	it('the same signed out: once in 30 days, and no map is paused for it until an account is heard from', async () => {
		await open(null);
		await packs.downloadRegionPack('cape-town');
		expect(await lim.makeFreeGroup('cederberg')).toEqual({ result: 'refused', freeGroup: 'cape-town', changeFrom: at(30) });
		later(31);
		expect(await lim.makeFreeGroup('cederberg')).toEqual({ result: 'ok' });
		expect(get(lim.regionLimit)).toMatchObject({ freeGroup: 'cederberg', changeFrom: at(61), pausedGroups: [], stayUntil: null });
		expect(status('cape-town')).toBe('ready');
		expect(await packs.downloadRegionPack('cederberg')).toBe('tried');
	});

	it('which to keep is asked once, after the 7 days; closed without an answer, the map last on is kept', async () => {
		have('cape-town', 'cederberg');
		answer = () => json(account({ freeRegionGroup: null }));
		await open('u1');
		expect(get(lim.regionLimit)).toMatchObject({ askWhichToKeep: false, stayUntil: at(7) });
		later(7);
		await ask();
		expect(get(lim.regionLimit)).toMatchObject({ askWhichToKeep: true, pausedGroups: [], suggestedGroup: 'cape-town' });
		// With no signal the answer is kept, and nothing pauses yet.
		answer = offline;
		await lim.answerWhichToKeep(null);
		expect(get(lim.regionLimit)).toMatchObject({ askWhichToKeep: false, freeGroup: 'cape-town', pausedGroups: [] });
		answer = () => json(account({ freeRegionGroup: null }));
		await ask();
		expect(puts).toEqual(['cape-town']);
		expect(get(lim.regionLimit)).toMatchObject({ askWhichToKeep: false, pausedGroups: ['cederberg'] });
	});

	it('a damaged decision is none', async () => {
		have('cape-town', 'cederberg');
		answer = offline;
		for (const bad of ['{', '{"limit":true}', '{"pausedGroups":["cederberg"]}']) {
			localStorage.setItem('spoorsny.region-limit', bad);
			await open('u1');
			expect(status('cederberg')).toBe('ready');
		}
	});
});
