import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { get } from 'svelte/store';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { moveOf, type OldHike } from '$lib/library/move';
import { encodeTrackFile } from '$lib/tracks/file';
import type { ParsedTrack, TrackPt } from '$lib/tracks/gpx';
import type { DemTile } from '$lib/tracks/heights';
import type { SavedTrack } from '$lib/tracks/store';
import { BASE, fakeAccount, type FakeAccount, type HikeWrite } from './fake-account';

// Each phone loads the whole app again: under a full run of the suite a test here can take many times what it does alone.
vi.setConfig({ testTimeout: 30_000 });

// Kept across resetModules, as in tracks/store.test.ts.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());
/** Whether the phone at work has the map's terrain, and its height, the same everywhere. */
const terrain = vi.hoisted(() => ({ here: false, heightM: 500 }));
vi.mock('$lib/tracks/terrain-reader', () => ({ terrainReader: () => Object.assign(async () => flat(terrain.heightM), { edition: terrain.here ? 1 : undefined, published: terrain.here }) }));
const flat = (m: number): DemTile => {
	const v = (m + 10000) * 10;
	return { size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) };
};

const me = { id: 'user-a', displayName: 'Anele', initials: 'A', role: 'USER' as const };
const signedIn = { accessToken: 'tok-a', accessExpiresAt: '2099-01-01T00:00:00.000Z', refreshToken: 'r', user: me };

/** What was on a phone before the move, and on the account: hikes and tracks kept apart. */
interface Before { hikes?: OldHike[]; tracks?: SavedTrack[] }
const mine = { owner: me.id, uploaded: true } as const;

/** The app on one phone, signed in, that makes the move of what it had `before` as it starts, before it has synced anything. */
async function phone(account: FakeAccount, before: Before = {}, closed?: IDBFactory) {
	const disk = closed ?? new IDBFactory();
	globalThis.indexedDB = disk;
	vi.resetModules();
	if (!closed) {
		const db = await import('$lib/journal/db');
		await db.getOldHikes();
		const journalDb = await openDB('kaapspoor');
		for (const h of before.hikes ?? []) await journalDb.put('hikes', h);
		journalDb.close();
		const tracksDb = await openDB('spoorsny-tracks', 2, { upgrade(d) { d.createObjectStore('tracks', { keyPath: 'id' }); } });
		for (const t of before.tracks ?? []) await tracksDb.put('tracks', t);
		tracksDb.close();
	}

	await import('$lib/library/move-stores');
	const journal = await import('$lib/journal/store');
	const routes = await import('$lib/library/routes');
	const points = await import('$lib/library/points');
	const tracks = await import('$lib/tracks/store');
	const { newLine } = await import('$lib/tracks/measure');
	const { movePart } = await import('$lib/hike/move-part');
	const photos = await import('$lib/photos/store');
	const { configureSession, restoreSession } = await import('$lib/account/session');
	const { syncNow, syncState } = await import('./sync');
	configureSession({ storage: { load: () => signedIn, save: () => {}, clear: () => {} }, fetch: account.fetch, baseUrl: BASE });
	restoreSession();
	journal.viewer.set(me.id);
	await journal.hydrate();
	await tracks.loadTracks();
	/** Its own disk is the one in use while it works. */
	const on = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => (...a: A): Promise<R> => {
		globalThis.indexedDB = disk;
		return fn(...a);
	};
	return {
		/** Closed, and opened again with what is on its disk. */
		reopen: () => phone(account, {}, disk),
		/** The ids of the hikes the lists and the totals have, and how many the account page counts as waiting or refused. */
		listed: () => get(journal.visibleHikes).map((h) => h.id).sort(),
		walked: () => get(journal.walkedHikes).map((h) => h.id).sort(),
		counts: () => { const { pendingCount, errorCount } = get(syncState); return { pendingCount, errorCount }; },
		exported: on(async () => (JSON.parse((await (await import('$lib/journal/export-all')).exportAll()).json).hikes as { id: string }[]).map((h) => h.id).sort()),
		importFile: on(async (json: string, mode: 'merge' | 'replace' = 'merge') => (await import('$lib/journal/io')).importFile(json, mode)),
		exportFile: on(async () => (await (await import('$lib/journal/export-all')).exportAll()).json),
		readNotTaken: on(journal.readNotTaken), shareLine: on(journal.shareHeldLine), words: (id: string) => journal.notTakenWords(get(journal.hikes).get(id)!),
		photosOn: (id: string) => get(photos.photoRecords).filter((p) => p.hikeId === id && !p.deleted).map((p) => p.id),
		sync: on(async () => {
			await syncNow();
			expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0, errorCount: 0, routePendingCount: 0, routeErrorCount: 0 });
		}),
		/** A run that may leave something waiting. */
		run: on(syncNow),
		review: on(journal.setReview),
		updateHike: on(journal.updateHike), deleteHike: on(journal.deleteHike), removeLine: on(journal.removeLine), walkedRoute: on(routes.walkedRoute),
		renameRoute: on(routes.renameRoute), deleteRoute: on(routes.deleteRoute),
		addRoute: on(async (name: string) => (await routes.addRoutes([{ ...trackOf(), name }]))[0].id),
		record: on(async (title: string) => {
			const id = crypto.randomUUID();
			return journal.logHike({ id, routeId: null, date: '2026-12-01', notes: '', title }, newLine(id, trackOf(), 'recorded'));
		}),
		/** A walk with its start and finish, as the recorder saves one. */
		walk: on(async (line: ParsedTrack) => {
			const id = crypto.randomUUID();
			const at = (p: TrackPt) => new Date(p[3]!).toISOString();
			return journal.logHike({ id, routeId: null, date: '2026-12-01', notes: '', title: 'Walk', startedAt: at(line.segments[0][0]), finishedAt: at(line.segments[0].at(-1)!) }, newLine(id, line, 'recorded'));
		}),
		movePart: on(movePart),
		addPhoto: on(async (hikeId: string, p: TrackPt) => {
			const file = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
			const taken = new Date(p[3]!).toISOString();
			return (await photos.addPhoto(hikeId, { full: file, thumb: file, width: 4, height: 3, takenAt: taken, place: null }, { lon: p[0], lat: p[1], alongM: 0 })).id;
		}),
		/** A photo as the account gives it, pinned on another phone. */
		photoComes: on((id: string) => photos.applyServerPhoto(id, (c) => ({ ...c!, pin: { lon: 18.4, lat: -33.9401, alongM: 1100 }, pending: false, uploaded: true }))),
		updatePhoto: on(photos.updatePhoto),
		photo: (id: string) => get(photos.photoRecords).find((p) => p.id === id),
		giveHeights: on(async (id: string) => tracks.giveHeights(id, Object.assign(async () => flat(terrain.heightM), { edition: 1, published: true }))),
		/** The points of the line that are kept, and those that are shown. */
		kept: (id: string) => get(points.pointsHere).get(id)?.segments.flat() ?? [],
		shown: (id: string) => get(tracks.trackRecords).find((t) => t.id === id)?.segments.flat() ?? [],
		hike: (id: string) => get(journal.hikes).get(id),
		route: (id: string) => get(routes.ownRouteRecords).find((r) => r.id === id),
		/** Every live hike with its line, and the live routes, each with how many points of it are here. */
		library: () => {
			const count = (id: string | undefined) => (id === undefined ? null : (get(points.pointsHere).get(id)?.segments.flat().length ?? 0));
			return {
				hikes: [...get(journal.hikes).values()].filter((h) => !h.deleted).map((h) => `${h.id}: ${h.line?.fileId ?? 'none'} ${count(h.line?.fileId) ?? ''}`.trim()).sort(),
				routes: get(routes.ownRouteRecords).filter((r) => !r.deleted).map((r) => `${r.id} ${count(r.id)}`).sort()
			};
		},
		points: () => [...get(points.pointsHere).keys()].sort()
	};
}
type Phone = Awaited<ReturnType<typeof phone>>;

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
/** The account once its server has made the same move of what was synced to it, by the same rule. */
const moved = (before: Before): Promise<FakeAccount> => sent(fakeAccount(), before);
/** What a phone had `before`, on the account as the move sends it. */
async function sent(account: FakeAccount, { hikes = [], tracks = [] }: Before): Promise<FakeAccount> {
	const line = new Map(tracks.map((t) => [t.id, t]));
	for (const t of tracks) account.putFile(me.id, t.id, await encodeTrackFile(t));
	const m = moveOf(hikes, tracks);
	for (const h of m.hikes) {
		const t = h.line && line.get(h.line.fileId)!;
		account.putHike(me.id, h.id, {
			routeId: h.routeId, title: h.title, description: h.description, hideEnds: h.hideEnds, date: h.date, notes: h.notes, visibility: h.visibility, notesVisibility: 'PRIVATE',
			startedAt: h.startedAt, finishedAt: h.finishedAt, updatedAt: h.updatedAt, deleted: h.deleted, plan: null, review: null, shareConfirmed: h.shareConfirmed ?? false,
			distanceM: h.distanceM, ascentM: h.ascentM, movingS: h.movingS, figuresMark: h.measuredOn ?? null,
			line: t && { fileId: t.id, source: t.source === 'recorded' ? 'RECORDED' : 'IMPORTED', startedAt: iso(t.startedAt), endedAt: iso(t.endedAt), bbox: [...t.bbox], line: t.segments.map((s) => s.map((p) => [p[0], p[1]])) }
		} as HikeWrite);
	}
	for (const r of m.routes) {
		account.putRoute(me.id, r.id, { name: r.name, source: 'IMPORTED', addedAt: iso(r.addedAt)!, distanceM: r.distanceM, ascentM: r.ascentM, updatedAt: r.updatedAt, deleted: r.deleted });
	}
	account.log.length = 0;
	return account;
}

/** Each case both ways: who is first to sync. Each then hears of the other. */
const ORDERS = [['the first', true], ['the second', false]] as const;
async function inTurn(a: Phone, b: Phone, aFirst: boolean): Promise<void> {
	for (const p of aFirst ? [a, b, a, b] : [b, a, b, a]) await p.sync();
}

// The modules' first load is slow, and no case's own.
beforeAll(async () => { await phone(fakeAccount()); }, 60_000);
beforeEach(() => { vi.stubGlobal('fetch', undefined); });
const reach = (account: FakeAccount) => { vi.stubGlobal('fetch', account.fetch); return account; };

describe('two phones on one account', () => {
	const synced: Required<Before> = {
		hikes: [hikeOf({ id: 'h1', trackId: 't1', owner: me.id }), hikeOf({ id: 'h2', title: 'By hand', owner: me.id })],
		tracks: [trackOf({ id: 't1', ...mine }), trackOf({ id: 'free', ...mine, startedAt: Date.parse('2026-12-03T08:00:00Z'), endedAt: Date.parse('2026-12-03T10:00:00Z') }), trackOf({ id: 'file', source: 'imported', ...mine })]
	};
	const ALL = { hikes: ['free: free 2', 'h1: t1 2', 'h2: none'], routes: ['file 2'] };

	it.each(ORDERS)('one phone moved offline and one online meet with the same ids and no walk twice: %s syncs first', async (_, aFirst) => {
		const account = reach(await moved(synced));
		const a = await phone(account, synced);
		// This one walked with no signal before it was updated: nobody else has heard of it.
		const b = await phone(account, { hikes: synced.hikes, tracks: [...synced.tracks, trackOf({ id: 'new', owner: me.id, pending: true })] });
		expect([a.library(), b.library().hikes]).toEqual([ALL, [...ALL.hikes, 'new: new 2'].sort()]);
		await inTurn(a, b, aFirst);
		const all = { ...ALL, hikes: [...ALL.hikes, 'new: new 2'].sort() };
		expect(a.library()).toEqual(all);
		expect(b.library()).toEqual(all);
		expect([...account.hikes.keys()].sort()).toEqual(['free', 'h1', 'h2', 'new']);
		// Only the new one's file went up, and only it came down: the points of the rest were here.
		expect(account.log.filter((l) => l.startsWith('r2'))).toEqual(['r2put:new', 'r2get:new']);
	});

	it.each(ORDERS)('a phone that had the recording and not its hike gives the line to that hike, and deletes nothing: %s syncs first', async (_, aFirst) => {
		const all: Before = { hikes: [hikeOf({ id: 'h1', trackId: 't1', owner: me.id, title: 'Mine' })], tracks: [trackOf({ id: 't1', ...mine })] };
		const account = reach(await moved(all));
		const a = await phone(account, all);
		const b = await phone(account, { tracks: all.tracks });
		expect(b.library().hikes).toEqual(['t1: t1 2']);
		await inTurn(a, b, aFirst);
		expect(a.library()).toEqual({ hikes: ['h1: t1 2'], routes: [] });
		// Whose doing its own hike of it is, the phone cannot know: it stays, on this phone alone, without the line.
		expect(b.library()).toEqual({ hikes: ['h1: t1 2', 't1: none'], routes: [] });
		expect(account.log.filter((l) => /^(r2|file|hike:|upload)/.test(l))).toEqual([]);
		expect([...account.hikes.values()].filter((r) => !r.hike.deleted).map((r) => r.hike.id)).toEqual(['h1']);
		expect(account.objects.size).toBe(1);
	});

	it('a second hike of a recording with something written in it stays, without the line', async () => {
		const all: Before = { hikes: [hikeOf({ id: 'h1', trackId: 't1', owner: me.id, title: 'Mine' })], tracks: [trackOf({ id: 't1', ...mine })] };
		const account = reach(await moved(all));
		const b = await phone(account, { tracks: all.tracks });
		await b.updateHike('t1', { notes: 'the gate was shut' });
		await b.sync();
		await b.sync();
		expect(b.library().hikes).toEqual(['h1: t1 2', 't1: none']);
		expect(account.log.filter((l) => l.startsWith('r2'))).toEqual([]);
		expect(account.hike('t1')).toMatchObject({ notes: 'the gate was shut', deleted: false, line: null });
		expect(account.hike('h1')!.line!.fileId).toBe('t1');
	});

	it.each(ORDERS)('a phone moved offline with a later edit wins that edit: %s syncs first', async (_, aFirst) => {
		const account = reach(await moved(synced));
		const a = await phone(account, synced);
		const edited = { ...synced.hikes[0], title: 'Edited with no signal', updatedAt: '2026-12-05T12:00:00.000Z', pending: true };
		const b = await phone(account, { ...synced, hikes: [edited, synced.hikes[1]] });
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) {
			expect(p.hike('h1')).toMatchObject({ title: 'Edited with no signal', pending: false });
			expect(p.library()).toEqual(ALL);
		}
		expect(account.hike('h1')).toMatchObject({ title: 'Edited with no signal', line: { fileId: 't1' } });
	});

	it.each(ORDERS)('a recording saved on one phone is one hike on the other, with its file: %s syncs first', async (_, aFirst) => {
		const account = reach(fakeAccount());
		const [a, b] = [await phone(account), await phone(account)];
		const { id } = await a.record('Up at dawn');
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) expect(p.library()).toEqual({ hikes: [`${id}: ${id} 2`], routes: [] });
		expect(b.hike(id)).toMatchObject({ title: 'Up at dawn', distanceM: a.hike(id)!.distanceM, visible: true });
	});

	it.each(ORDERS)('a hike deleted on one phone is gone on the other, line and points: %s syncs first', async (_, aFirst) => {
		const account = reach(await moved(synced));
		const [a, b] = [await phone(account, synced), await phone(account, synced)];
		await a.deleteHike('h1');
		await b.updateHike('h1', { notes: 'later, on the other' });
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) {
			expect(p.library()).toEqual({ ...ALL, hikes: ['free: free 2', 'h2: none'] });
			expect(p.points()).toEqual(['file', 'free']);
		}
		expect(account.objects.has(account.key(me.id, 't1'))).toBe(false);
	});

	it.each(ORDERS)('a route imported on one phone is on the other, renamed on both and then gone from both: %s syncs first', async (_, aFirst) => {
		const account = reach(fakeAccount());
		const [a, b] = [await phone(account), await phone(account)];
		const id = await a.addRoute('Plan');
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) expect(p.library()).toEqual({ hikes: [], routes: [`${id} 2`] });
		expect(account.log.filter((l) => l.startsWith('r2'))).toEqual([`r2put:${id}`, `r2get:${id}`]);
		await a.renameRoute(id, 'First');
		await new Promise((r) => setTimeout(r, 5));
		await b.renameRoute(id, 'Second');
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) expect(p.route(id)).toMatchObject({ name: 'Second', pending: false });
		await b.deleteRoute(id);
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) expect([p.library(), p.points()]).toEqual([{ hikes: [], routes: [] }, []]);
		expect(account.objects.size).toBe(0);
	});

	it.each(ORDERS)('I walked this on one phone is a hike with the points, though the route was renamed on the other meanwhile: %s syncs first', async (_, aFirst) => {
		const account = reach(await moved(synced));
		const [a, b] = [await phone(account, synced), await phone(account, synced)];
		const { id } = await a.walkedRoute('file', '2026-12-20', 'PRIVATE', { title: 'Walked it' });
		await b.renameRoute('file', 'Another name');
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) expect(p.library()).toEqual({ hikes: [...ALL.hikes, `${id}: file 2`].sort(), routes: [] });
		expect(account.log.filter((l) => /^(r2|upload|route-upload)/.test(l))).toEqual([]);
		expect(account.objects.has(account.key(me.id, 'file'))).toBe(true);
	});

	it.each(ORDERS.flatMap((o) => [[...o, 'deleteHike'], [...o, 'removeLine']] as const))('a route walked on one phone, and undone there before it synced, goes from both; one still walked stays a hike: %s syncs first (%s, %s)', async (_, aFirst, undo) => {
		const before = { ...synced, tracks: [...synced.tracks, trackOf({ id: 'other', source: 'imported', ...mine })] };
		const account = reach(await moved(before));
		const [a, b] = [await phone(account, before), await phone(account, before)];
		const { id } = await a.walkedRoute('file', '2026-12-20', 'PRIVATE', { title: 'Not after all' });
		const { id: kept } = await a.walkedRoute('other', '2026-12-20', 'PRIVATE', { title: 'Walked it' });
		await a[undo](id);
		await inTurn(a, b, aFirst);
		const left = undo === 'removeLine' ? [`${id}: none`] : [];
		for (const p of [a, b]) {
			expect(p.library()).toEqual({ hikes: [...ALL.hikes, ...left, `${kept}: other 2`].sort(), routes: [] });
			expect(p.points()).not.toContain('file');
		}
		expect(account.route('file')!.deleted).toBe(true);
		expect(account.objects.has(account.key(me.id, 'file'))).toBe(false);
		expect(account.hike(kept)!.line!.fileId).toBe('other');
		expect(account.objects.has(account.key(me.id, 'other'))).toBe(true);
		expect(account.log.filter((l) => l === 'route:other')).toEqual([]);
	});

	it.each(ORDERS)('a recording deleted in the app of before, which the account had not heard, is deleted, file and all: %s syncs first', async (_, aFirst) => {
		const account = reach(await moved(synced));
		const a = await phone(account, synced);
		const b = await phone(account, { ...synced, tracks: synced.tracks.map((t) => (t.id === 'free' ? { ...t, segments: [], deleted: true, pending: true } : t)) });
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) {
			expect(p.library()).toEqual({ ...ALL, hikes: ['h1: t1 2', 'h2: none'] });
			expect(p.hike('free')).not.toHaveProperty('notTaken');
		}
		expect(account.hike('free')!.deleted).toBe(true);
		expect(account.objects.has(account.key(me.id, 'free'))).toBe(false);
	});

	it.each(ORDERS)('I walked this on one phone is a hike and no route on the other: %s syncs first', async (_, aFirst) => {
		const account = reach(await moved(synced));
		const [a, b] = [await phone(account, synced), await phone(account, synced)];
		const { id } = await a.walkedRoute('file', '2026-12-20', 'PRIVATE', { title: 'Walked it' });
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) expect(p.library()).toEqual({ hikes: [...ALL.hikes, `${id}: file 2`].sort(), routes: [] });
		expect(account.route('file')!.deleted).toBe(true);
		expect(account.log.filter((l) => /^(r2|upload)/.test(l))).toEqual([]);
	});
});

describe('what the move must not take for the account’s', () => {
	beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-31T08:00:00Z') }); });
	afterEach(() => { vi.useRealTimers(); });
	/** Long enough for an upload that failed once. */
	const wait = () => { vi.setSystemTime(Date.now() + 5 * 60_000); };
	const track = trackOf({ id: 't1', ...mine });
	const h1 = hikeOf({ id: 'h1', trackId: 't1', owner: me.id });
	const deleted = (over: Partial<OldHike> = {}): OldHike => ({ ...h1, title: '', date: null, startedAt: null, finishedAt: null, deleted: true, pending: true, updatedAt: '2026-12-20T08:00:00.000Z', ...over });

	it('a recording whose hike was deleted here before the account heard: edited later, it still has its line, here and there', async () => {
		const account = reach(await moved({ hikes: [h1], tracks: [track] }));
		const a = await phone(account, { hikes: [deleted()], tracks: [track] });
		expect(a.library().hikes).toEqual(['t1: t1 2']);
		await a.run();
		expect(account.hike('h1')!.deleted).toBe(true);
		wait();
		await a.run();
		await a.updateHike('t1', { notes: 'windy' });
		wait();
		await a.sync();
		expect(a.points()).toEqual(['t1']);
		expect(a.library().hikes).toEqual(['t1: t1 2']);
		expect(account.hike('t1')).toMatchObject({ notes: 'windy', deleted: false, line: { fileId: 't1' } });
		expect(account.objects.has(account.key(me.id, 't1'))).toBe(true);
	});

	it('an imported line whose hike was deleted here: a route to follow, here and there', async () => {
		const file = { ...track, source: 'imported' as const };
		const account = reach(await moved({ hikes: [h1], tracks: [file] }));
		const a = await phone(account, { hikes: [deleted()], tracks: [file] });
		await a.run();
		wait();
		await a.sync();
		expect(a.library().routes).toEqual(['t1 2']);
		expect(account.route('t1')).toMatchObject({ deleted: false });
		expect(account.objects.has(account.key(me.id, 't1'))).toBe(true);
	});

	describe.each(['recorded', 'imported'] as const)('a line never downloaded here, whose hike was deleted here: %s', (source) => {
		const kept = () => ({ ...track, source });
		const away = () => ({ ...kept(), segments: [], needsFile: true });
		const settled = (account: FakeAccount, a: Phone) => {
			expect(account.hike('h1')!.deleted).toBe(true);
			expect(a.library()).toEqual(source === 'recorded' ? { hikes: ['t1: t1 2'], routes: [] } : { hikes: [], routes: ['t1 2'] });
			expect(source === 'recorded' ? account.hike('t1')!.line!.fileId : account.route('t1')!.deleted).toBe(source === 'recorded' ? 't1' : false);
			expect(account.objects.has(account.key(me.id, 't1'))).toBe(true);
			expect(JSON.stringify(account.hikePuts)).not.toContain('fetchFirst');
		};

		it('is fetched before the deletion is sent, and goes up again as its own', async () => {
			const account = reach(await moved({ hikes: [h1], tracks: [kept()] }));
			const a = await phone(account, { hikes: [deleted()], tracks: [away()] });
			await a.run();
			expect(a.points()).toEqual(['t1']);
			wait();
			await a.run();
			wait();
			await a.sync();
			settled(account, a);
		});

		it.each(['storage', 'the account'])('that %s cannot give now: the deletion waits, and nothing else does', async (which) => {
			const account = reach(await moved({ hikes: [h1, hikeOf({ id: 'h2', title: 'By hand', owner: me.id })], tracks: [kept()] }));
			const a = await phone(account, { hikes: [deleted(), hikeOf({ id: 'h2', title: 'Renamed', owner: me.id, pending: true, updatedAt: '2026-12-20T08:00:00.000Z' })], tracks: [away()] });
			if (which === 'storage') account.net.r2Down = true;
			else account.net.lineFile = 503;
			await a.run();
			await a.run();
			expect(account.hike('h2')!.title).toBe('Renamed');
			expect(account.hikePuts.map((p) => p.id)).not.toContain('h1');
			// Asked for once through the deleted hike, and then not before its time.
			expect(account.log.filter((l) => l === 'file:h1')).toHaveLength(1);
			expect(a.hike('h1')).toMatchObject({ pending: true, attempts: 1 });
			account.net.r2Down = false;
			account.net.lineFile = 200;
			for (let i = 0; i < 3; i++) { wait(); await a.run(); }
			await a.sync();
			expect(a.hike('h2')!.title).toBe('Renamed');
			expect(account.hike('h1')!.deleted).toBe(true);
			expect(a.points()).toEqual(['t1']);
			expect(account.objects.has(account.key(me.id, 't1'))).toBe(true);
		});
	});

	it('a line whose record the account refused, its file swept since: it stays, and goes up again', async () => {
		// As the old sync left one: the file up, the record not taken. The account's hike points at a line it never had.
		const refused = { ...track, syncError: 'A line can have at most 2000 points.' };
		const account = reach(await moved({ hikes: [h1] }));
		const a = await phone(account, { hikes: [h1], tracks: [refused] });
		await a.run();
		expect(a.points()).toEqual(['t1']);
		expect(a.library().hikes).toEqual(['h1: t1 2']);
		wait();
		await a.run();
		wait();
		await a.sync();
		expect(a.library().hikes).toEqual(['h1: t1 2']);
		expect(account.hike('h1')!.line!.fileId).toBe('t1');
		expect(account.objects.has(account.key(me.id, 't1'))).toBe(true);
	});

	it('a hike the account refused does not take the line off the hike the account made of the recording', async () => {
		const account = reach(await moved({ tracks: [track] }));
		const own = { ...h1, id: 'own', syncError: 'That route does not exist.' };
		account.refuse.add('own');
		const a = await phone(account, { hikes: [own], tracks: [track] });
		await a.run();
		await a.run();
		expect(a.library().hikes).toEqual(['own: t1 2', 't1: t1 2']);
		expect(account.hike('t1')!.line!.fileId).toBe('t1');
	});
});

describe('a hike trimmed on one of two phones', () => {
	beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-31T08:00:00Z') }); });
	afterEach(() => { vi.useRealTimers(); terrain.here = false; });
	const pass = () => { vi.setSystemTime(Date.now() + 60_000); };
	const START = Date.parse('2026-12-01T06:00:00Z');
	const minute = (n: number) => START + n * 60_000;
	/** Twelve points, one a minute, each far enough to one side to be kept when the line is simplified. */
	const twelve = Array.from({ length: 12 }, (_, i): TrackPt => [18.4 + (i % 2) * 0.0005, -33.95 + i * 0.0009, 100 + i * 10, minute(i)]);
	const line = (): ParsedTrack => ({ name: 'Walk', segments: [twelve], marks: [] });
	const measured = async (to: number, heightM?: number) => {
		const { measure } = await import('$lib/tracks/measure');
		const inside = twelve.slice(0, to + 1);
		const { distanceM, ascentM, movingS } = measure({ segments: [inside], ...(heightM === undefined ? {} : { mapHeights: [inside.map(() => heightM)] }) });
		return { distanceM, ascentM, movingS };
	};
	/** Two phones that both have the walk and its points, as the account has. */
	async function both() {
		const account = reach(fakeAccount());
		const [a, b] = [await phone(account), await phone(account)];
		const { id } = await a.walk(line());
		await a.sync();
		await b.sync();
		pass();
		/** All three have the hike up to this minute and no further, and both phones all its points. */
		const areAll = async (to: number, heightM?: number) => {
			const figures = await measured(to, heightM);
			const finishedAt = new Date(minute(to)).toISOString();
			for (const p of [a, b]) {
				expect(p.kept(id)).toEqual(twelve);
				expect(p.shown(id)).toEqual(twelve.slice(0, to + 1));
				expect(p.hike(id)).toMatchObject({ ...figures, finishedAt, pending: false, line: { endedAt: minute(to), part: { from: null, to: minute(to) } } });
				expect(p.hike(id)!.line).not.toHaveProperty('partWaiting');
			}
			const h = account.hike(id)!;
			expect(h).toMatchObject({ ...figures, line: { line: [twelve.slice(0, to + 1).map((p) => [p[0], p[1]])] } });
			expect([h.finishedAt, h.line!.endedAt].map((t) => Date.parse(t!))).toEqual([minute(to), minute(to)]);
		};
		return { account, a, b, id, areAll };
	}

	it.each(ORDERS)('a trim made offline outlives a title changed on another phone: %s syncs first', async (_, aFirst) => {
		const { account, a, b, id, areAll } = await both();
		await a.movePart(id, { from: null, to: minute(7) });
		pass();
		await b.updateHike(id, { title: 'Theirs' });
		await inTurn(a, b, aFirst);
		await areAll(7);
		expect(account.hike(id)!.line!.line!.flat()).toHaveLength(8);
		for (const h of [a.hike(id), b.hike(id), account.hike(id)]) expect(h!.title).toBe('Theirs');
	});

	it.each(ORDERS)('a title changed offline outlives a trim made before it on another phone, and the trim it: %s syncs first', async (_, aFirst) => {
		const { account, a, b, id, areAll } = await both();
		await b.movePart(id, { from: null, to: minute(7) });
		pass();
		await a.updateHike(id, { title: 'Mine' });
		await inTurn(a, b, aFirst);
		await areAll(7);
		for (const h of [a.hike(id), b.hike(id), account.hike(id)]) expect(h!.title).toBe('Mine');
	});

	it.each(ORDERS)('a title changed before a trim on another phone outlives the trim: %s syncs first', async (_, aFirst) => {
		const { account, a, b, id, areAll } = await both();
		await a.updateHike(id, { title: 'Before it' });
		pass();
		await b.movePart(id, { from: null, to: minute(7) });
		await inTurn(a, b, aFirst);
		await areAll(7);
		for (const h of [a.hike(id), b.hike(id), account.hike(id)]) expect(h!.title).toBe('Before it');
	});

	it('a hike of which only the part changed is sent, and is no later for it', async () => {
		const { account, a, id } = await both();
		const { updatedAt } = account.hike(id)!;
		account.hikePuts.length = 0;
		await a.movePart(id, { from: null, to: minute(7) });
		await a.sync();
		expect(account.hikePuts.map((p) => p.id)).toEqual([id]);
		expect(Date.parse(account.hike(id)!.updatedAt)).toBe(Date.parse(updatedAt));
		expect(account.hike(id)!.line!.line!.flat()).toHaveLength(8);
	});

	it('the photos here are pinned to the part that comes, and back when it is moved back out', async () => {
		const { account, a, b, id } = await both();
		account.net.photoStorage = true;
		const [inside, after] = [await b.addPhoto(id, twelve[3]), await b.addPhoto(id, [...twelve[11].slice(0, 3), minute(40)] as unknown as TrackPt)];
		const late = b.photo(after)!;
		await a.movePart(id, { from: null, to: minute(7) });
		await a.sync();
		await b.run();
		expect(b.photo(inside)!.pin).toMatchObject({ lat: twelve[3][1] });
		// Nobody wrote on it: what was written on another phone meanwhile is not undone.
		expect(b.photo(after)).toMatchObject({ pin: null, updatedAt: late.updatedAt });
		// One that comes later, still pinned where the hike no longer is.
		await b.photoComes(after);
		await b.run();
		expect(b.photo(after)).toMatchObject({ pin: null, pending: false });
		const near = await b.addPhoto(id, [...twelve[11].slice(0, 3), minute(12)] as unknown as TrackPt);
		await b.run();
		// Taken minutes after the end that was moved, it is not at that end: only at one that is the recording's own.
		expect(b.photo(near)!.pin).toBeNull();
		pass();
		await a.movePart(id, { from: null, to: null });
		await a.sync();
		await b.run();
		expect(b.photo(near)!.pin!.lat).toBeCloseTo(twelve[11][1], 6);
	});

	it.each(ORDERS)('a caption changed before a trim on another phone outlives the trim: %s syncs first', async (_, aFirst) => {
		const { account, a, b, id, areAll } = await both();
		account.net.photoStorage = true;
		// Taken long after the finish, so its place is all that pins it.
		const photo = await a.addPhoto(id, [...twelve[11].slice(0, 3), minute(40)] as unknown as TrackPt);
		await a.sync();
		await b.sync();
		expect(b.photo(photo)!.pin).toMatchObject({ lat: twelve[11][1] });
		pass();
		await a.updatePhoto(photo, { description: 'The dam' });
		pass();
		await b.movePart(id, { from: null, to: minute(7) });
		await inTurn(a, b, aFirst);
		await areAll(7);
		for (const p of [a, b]) expect(p.photo(photo)).toMatchObject({ description: 'The dam', pin: null, pending: false });
		expect(account.photos.get(photo)).toMatchObject({ description: 'The dam' });
	});

	it.each(ORDERS)('the later of two trims of both ends is on both, with its figures: %s syncs first', async (_, aFirst) => {
		const { a, b, id, areAll } = await both();
		await a.movePart(id, { from: minute(3), to: minute(9) });
		pass();
		// Both ends are the hiker's word here: put at the recording's own start and back is moved, though it ends where it was.
		await b.movePart(id, { from: minute(1), to: minute(5) });
		await b.movePart(id, { from: null });
		await inTurn(a, b, aFirst);
		await areAll(5);
	});

	it.each(ORDERS.flatMap((o) => [[...o, 2, null], [...o, 2, 3], [...o, 4, 3]] as const))(
		'two trims made at the very same moment come to the narrower of the two on each side: %s syncs first (%s, from %s and from %s)', async (_, aFirst, fromA, fromB) => {
			const { account, a, b, id } = await both();
			await a.movePart(id, { from: minute(fromA), to: minute(9) });
			await b.movePart(id, { from: fromB === null ? null : minute(fromB), to: minute(5) });
			expect(a.hike(id)!.line!.part!.movedAt).toBe(b.hike(id)!.line!.part!.movedAt);
			pass();
			await inTurn(a, b, aFirst);
			const first = Math.max(fromA, fromB ?? 0);
			const inside = twelve.slice(first, 6);
			const { measure } = await import('$lib/tracks/measure');
			const { distanceM, ascentM, movingS } = measure({ segments: [inside] });
			for (const p of [a, b]) {
				expect(p.kept(id)).toEqual(twelve);
				expect(p.shown(id)).toEqual(inside);
				expect(p.hike(id)).toMatchObject({
					distanceM, ascentM, movingS, startedAt: iso(minute(first)), finishedAt: iso(minute(5)), pending: false,
					line: { startedAt: minute(first), endedAt: minute(5), part: { from: minute(first), to: minute(5) } }
				});
				expect(p.hike(id)!.line).not.toHaveProperty('partWaiting');
			}
			const h = account.hike(id)!;
			expect(h).toMatchObject({ distanceM, ascentM, movingS, line: { line: [inside.map((p) => [p[0], p[1]])] } });
			expect([h.startedAt, h.finishedAt, h.line!.startedAt, h.line!.endedAt].map((t) => Date.parse(t!))).toEqual([minute(first), minute(5), minute(first), minute(5)]);
		});

	describe('an end the hiker did not move on this phone is where another phone left it', () => {
		const HOUR = 3600_000;
		type Both = Awaited<ReturnType<typeof both>>;
		/** What the account shows of the hike: the minutes of its first and last point. */
		const onAccount = ({ account, id }: Both): [number, number] => {
			const drawn = account.hike(id)!.line!.line!.flat();
			const minuteOf = (p: number[]) => twelve.findIndex((t) => t[0] === p[0] && t[1] === p[1]);
			return [minuteOf(drawn[0]), minuteOf(drawn.at(-1)!)];
		};
		it('an end narrowed elsewhere is heard before the push, though an earlier pull passed its copy over', async () => {
			const x = await both();
			const { account, a, b, id } = x;
			await a.updateHike(id, { visibility: 'FRIENDS' });
			await a.sync();
			await b.sync();
			pass();
			await b.movePart(id, { from: minute(3) });
			await b.sync();
			expect(onAccount(x)).toEqual([3, 11]);
			pass();
			// An edit here that the account fails: this run's pull passes the account's copy over, and moves on.
			account.fail.add(id);
			await a.updateHike(id, { title: 'Later' });
			await a.run();
			account.fail.delete(id);
			pass();
			await a.movePart(id, { to: minute(8) });
			await a.run();
			await a.run();
			expect(onAccount(x)).toEqual([3, 8]);
			expect(account.friendSees(id)!.line!.flat()).toHaveLength(6);
		});

		/** All three have the hike between these minutes, with the figures and the times of that part. */
		const are = async (x: Both, from: number, to: number) => {
			const { account, a, b, id } = x;
			const inside = twelve.slice(from, to + 1);
			const { measure } = await import('$lib/tracks/measure');
			const { distanceM, ascentM, movingS } = measure({ segments: [inside] });
			for (const p of [a, b]) {
				expect(p.kept(id)).toEqual(twelve);
				expect(p.shown(id)).toEqual(inside);
				expect(p.hike(id)).toMatchObject({
					distanceM, ascentM, movingS, startedAt: iso(minute(from)), finishedAt: iso(minute(to)), pending: false,
					line: { startedAt: minute(from), endedAt: minute(to), part: { from: from === 0 ? null : minute(from), to: to === 11 ? null : minute(to) } }
				});
				expect(p.hike(id)!.line).not.toHaveProperty('partWaiting');
				expect(p.hike(id)!.syncError).toBeUndefined();
			}
			const h = account.hike(id)!;
			expect(h).toMatchObject({ distanceM, ascentM, movingS });
			expect(onAccount(x)).toEqual([from, to]);
			expect([h.startedAt, h.finishedAt, h.line!.startedAt, h.line!.endedAt].map((t) => Date.parse(t!))).toEqual([minute(from), minute(to), minute(from), minute(to)]);
		};
		/** Each syncs in turn. Once the account has the start no earlier than this, it never has it earlier again; and so the end, no later. */
		const inTurnNeverWider = async (x: Both, aFirst: boolean, from: number, to: number) => {
			const narrowed = { start: false, end: false };
			for (const p of aFirst ? [x.a, x.b, x.a, x.b] : [x.b, x.a, x.b, x.a]) {
				await p.sync();
				const [first, last] = onAccount(x);
				if (narrowed.start) expect(first).toBeGreaterThanOrEqual(from);
				if (narrowed.end) expect(last).toBeLessThanOrEqual(to);
				narrowed.start ||= first >= from;
				narrowed.end ||= last <= to;
				pass();
			}
			expect(narrowed.start || narrowed.end).toBe(true);
		};
		/** On a phone whose clock is an hour fast; the account's is right. */
		const fast = async (x: Both, fn: () => Promise<unknown>) => {
			const real = Date.now();
			x.account.net.clock = iso(real);
			vi.setSystemTime(real + HOUR);
			try { await fn(); } finally {
				vi.setSystemTime(real);
				x.account.net.clock = null;
			}
		};

		it.each(ORDERS.flatMap((o) => [[...o, 'the start was narrowed first'], [...o, 'the end was moved first']] as const))(
			'a start narrowed on one phone and an end moved on another that had not heard: neither is put back once the account has it: %s syncs first (%s, %s)', async (_, aFirst, which) => {
				const x = await both();
				const { a, b, id } = x;
				const startFirst = which === 'the start was narrowed first';
				const moves = [() => b.movePart(id, { from: minute(3) }), () => a.movePart(id, { to: minute(8) })];
				for (const move of startFirst ? moves : moves.reverse()) { await move(); pass(); }
				await inTurnNeverWider(x, aFirst, 3, 8);
				// The phone whose move is the later goes by what the account has of the other end, so both cuts stay where the earlier
				// move reached the account first. Where the later one did, the earlier, not yet sent, gives way to it whole, as
				// between any two trims: the later is the hiker's last word.
				const [from, to] = startFirst === aFirst ? (startFirst ? [0, 8] : [3, 11]) : [3, 8];
				await are(x, from, to);
			});

		it.each(ORDERS)('nor an end narrowed there by a start moved here later: %s syncs first', async (_, aFirst) => {
			const x = await both();
			const { a, b, id } = x;
			await b.movePart(id, { to: minute(6) });
			pass();
			await a.movePart(id, { from: minute(2) });
			pass();
			await inTurnNeverWider(x, aFirst, 2, 6);
			await are(x, 2, aFirst ? 11 : 6);
		});

		it('an end moved with no signal, on a phone that then changes the title, goes with the start as the account has it by then', async () => {
			const x = await both();
			const { account, a, b, id } = x;
			await b.movePart(id, { from: minute(3) });
			await b.sync();
			expect(onAccount(x)).toEqual([3, 11]);
			pass();
			account.net.down = true;
			await a.movePart(id, { to: minute(8) });
			await a.run();
			expect(a.hike(id)).toMatchObject({ pending: true, line: { part: { from: null, to: minute(8) }, partKept: { side: 'from' } } });
			pass();
			account.net.down = false;
			// Later than the account's copy: the copy itself is not taken, and its start still is.
			await a.updateHike(id, { title: 'Back in reach' });
			account.hikePuts.length = 0;
			await a.sync();
			// One write, that never showed the start again.
			expect(account.hikePuts.map((p) => [p.body.line!.part!.from, p.body.line!.part!.to].map((t) => Date.parse(t!)))).toEqual([[minute(3), minute(8)]]);
			expect(onAccount(x)).toEqual([3, 8]);
			await b.sync();
			await are(x, 3, 8);
			for (const h of [a.hike(id), b.hike(id), account.hike(id)]) expect(h!.title).toBe('Back in reach');
		});

		it('the account is asked first only where an end was moved here and the other was not', async () => {
			const x = await both();
			const { account, a, id } = x;
			account.log.length = 0;
			await a.movePart(id, { from: null, to: minute(8) });
			await a.sync();
			expect(account.log.slice(0, 2)).toEqual(['hikes:get', `hike:${id}`]);
			pass();
			account.log.length = 0;
			await a.movePart(id, { from: minute(2), to: minute(7) });
			await a.sync();
			expect(account.log[0]).toBe(`hike:${id}`);
			await a.sync();
			expect(a.hike(id)!.line).not.toHaveProperty('partKept');
		});

		it.each(ORDERS)('both ends moved here, one after the other, are the hiker’s later word on both: %s syncs first', async (_, aFirst) => {
			const x = await both();
			const { a, b, id } = x;
			await b.movePart(id, { from: minute(3), to: null });
			pass();
			await a.movePart(id, { from: null, to: minute(8) });
			pass();
			await a.movePart(id, { from: minute(1), to: minute(8) });
			pass();
			await inTurn(a, b, aFirst);
			await are(x, 1, 8);
		});

		it.each(ORDERS)('with nothing of the recording between the start set there and the end set here, the hike stays as the account has it: %s syncs first', async (_, aFirst) => {
			const x = await both();
			const { a, b, id } = x;
			await b.movePart(id, { from: minute(8), to: null });
			await b.sync();
			pass();
			await a.movePart(id, { from: null, to: minute(5) });
			pass();
			await inTurnNeverWider(x, aFirst, 8, 11);
			await are(x, 8, 11);
		});

		it('a phone whose clock is fast does not undo, with its next write, an end narrowed elsewhere since', async () => {
			const x = await both();
			const { account, a, b, id } = x;
			await fast(x, async () => {
				await a.movePart(id, { from: null, to: minute(8) });
				await a.sync();
			});
			// What the account made of its moment is the one the phone goes by from then on.
			expect(a.hike(id)!.line!.part!.movedAt).toBe(Date.parse(account.hike(id)!.line!.part!.movedAt));
			expect(a.hike(id)!.line!.part!.movedAt).toBeLessThanOrEqual(Date.now());
			pass();
			await b.sync();
			await b.movePart(id, { from: null, to: minute(6) });
			await b.sync();
			expect(onAccount(x)).toEqual([0, 6]);
			pass();
			await fast(x, async () => {
				await a.updateHike(id, { title: 'Ahead of its time' });
				await a.run();
				expect(onAccount(x)).toEqual([0, 6]);
				await a.sync();
			});
			await b.sync();
			await are(x, 0, 6);
			expect(account.hike(id)!.title).toBe('Ahead of its time');
		});

		it.each(ORDERS)('nor does it put back a start narrowed elsewhere when it moves the end: %s syncs first', async (_, aFirst) => {
			const x = await both();
			const { a, b, id } = x;
			await b.movePart(id, { from: minute(3), to: null });
			pass();
			await fast(x, () => a.movePart(id, { from: null, to: minute(8) }));
			let narrowed = false;
			for (const p of aFirst ? [a, b, a, b] : [b, a, b, a]) {
				await (p === a ? fast(x, () => a.sync()) : b.sync());
				const [first, last] = onAccount(x);
				if (narrowed) expect(first).toBe(3);
				narrowed ||= first === 3;
				if (p === a) expect(last).toBe(8);
				pass();
			}
			// Sent first, its later move is the hiker's last word, and the narrowing not yet sent gives way to it, as to any later trim.
			await are(x, aFirst ? 0 : 3, 8);
		});
	});

	it.each(ORDERS)('moved back out on one phone, it is the whole on both: %s syncs first', async (_, aFirst) => {
		const { account, a, b, id } = await both();
		await a.movePart(id, { from: null, to: minute(7) });
		await inTurn(a, b, aFirst);
		pass();
		await b.movePart(id, { from: null, to: null });
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) {
			expect(p.shown(id)).toEqual(twelve);
			expect(p.hike(id)).toMatchObject({ ...(await measured(11)), finishedAt: new Date(minute(11)).toISOString(), pending: false });
		}
		expect(account.hike(id)!.line!.line!.flat()).toHaveLength(12);
	});

	it('a phone that gets a trimmed hike has the whole recording and shows the part', async () => {
		const account = reach(fakeAccount());
		const a = await phone(account);
		const { id } = await a.walk(line());
		await a.movePart(id, { from: null, to: minute(7) });
		await a.sync();
		const b = await phone(account);
		await b.sync();
		expect(b.kept(id)).toHaveLength(12);
		expect(b.shown(id)).toHaveLength(8);
		const { distanceM, ascentM, movingS, startedAt, finishedAt } = a.hike(id)!;
		expect({ distanceM, ascentM, movingS }).toEqual(await measured(7));
		expect(b.hike(id)).toMatchObject({ distanceM, ascentM, movingS, startedAt, finishedAt, line: { part: a.hike(id)!.line!.part } });
	});

	it.each(ORDERS)('an app that says nothing of parts changes the title and not the line: %s syncs first', async (_, aFirst) => {
		const { account, a, b, id, areAll } = await both();
		const { revision: _r, mapPictureCurrent: _m, part: _p, id: _i, line: whole, ...before } = account.hike(id)!;
		await a.movePart(id, { from: null, to: minute(7) });
		await a.sync();
		pass();
		const { part: _n, fileBytes: _b, ...told } = whole!;
		account.putHike(me.id, id, { ...before, title: 'From an old app', line: told, updatedAt: new Date().toISOString() } as HikeWrite);
		await inTurn(a, b, aFirst);
		await areAll(7);
		for (const h of [a.hike(id), b.hike(id), account.hike(id)]) expect(h!.title).toBe('From an old app');
	});

	it.each(ORDERS)("figures put right on a phone with terrain are the part's on both: %s syncs first", async (_, aFirst) => {
		const { account, a, b, id, areAll } = await both();
		/** The first has the map's terrain and the second has not. */
		const withMap = async (fn: () => Promise<unknown>) => { terrain.here = true; await fn(); terrain.here = false; };
		await withMap(async () => { await a.giveHeights(id); await a.sync(); });
		await b.sync();
		expect(b.hike(id)).toMatchObject({ measuredOn: 103, ascentM: 0 });
		pass();
		await b.movePart(id, { from: null, to: minute(7) });
		expect(b.hike(id)!.measuredOn).toBe(3);
		expect(b.hike(id)!.ascentM).toBeGreaterThan(0);
		for (const first of [aFirst, !aFirst, aFirst, !aFirst]) await (first ? withMap(() => a.sync()) : b.sync());
		await b.sync();
		await areAll(7, terrain.heightM);
		expect(account.hike(id)!.figuresMark).toBe(103);
	});
});

describe('a hike split from its recording by "ended earlier", on two phones', () => {
	beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-31T08:00:00Z') }); });
	afterEach(() => { vi.useRealTimers(); });
	const pass = () => { vi.setSystemTime(Date.now() + 60_000); };
	const at = (time: string) => Date.parse(`2026-12-21T${time}:00Z`);
	/** 06:00 to 09:30, a point every ten minutes. */
	const all = Array.from({ length: 22 }, (_, i): TrackPt => [18.4 + (i % 2) * 0.001, -33.95 + i * 0.002, 100 + i, at('06:00') + i * 600_000]);
	const between = (from: string, to: string) => all.filter((p) => p[3]! >= at(from) && p[3]! <= at(to));
	const flat2 = (points: TrackPt[]) => points.map((p) => [p[0], p[1]]);
	const split = (over: Partial<OldHike> = {}): Required<Before> => ({
		hikes: [hikeOf({ id: 'h1', title: 'Mine', date: '2026-12-21', startedAt: iso(at('06:00')), finishedAt: iso(at('08:00')), owner: me.id, shareConfirmed: true, ...over })],
		tracks: [trackOf({ id: 'rec', ...mine, name: 'Track 21 Dec 2026', segments: [all], startedAt: at('06:00'), endedAt: at('09:30'), bbox: [18.4, -33.95, 18.401, -33.9], addedAt: at('09:30'), updatedAt: iso(at('09:30'))! })]
	});
	const both = async (over: Partial<OldHike> = {}) => {
		const before = split(over);
		const account = reach(await moved(before));
		const [a, b] = [await phone(account, before), await phone(account, before)];
		return { account, a, b };
	};
	const drawn = (account: FakeAccount, id = 'h1') => account.hike(id)!.line?.line?.flat() ?? null;
	/** Both phones and the account have the hiker's hike alone, with the whole recording kept and this much of it shown. */
	const areOne = (account: FakeAccount, phones: Phone[], from: string, to: string) => {
		expect([...account.hikes.values()].filter((r) => !r.hike.deleted).map((r) => r.hike.id)).toEqual(['h1']);
		expect(account.hike('h1')).toMatchObject({ title: 'Mine', line: { fileId: 'rec' } });
		expect(drawn(account)).toEqual(flat2(between(from, to)));
		expect([account.hike('h1')!.startedAt, account.hike('h1')!.finishedAt].map((t) => Date.parse(t!))).toEqual([at(from), at(to)]);
		expect(account.objects.has(account.key(me.id, 'rec'))).toBe(true);
		for (const p of phones) {
			expect(p.library()).toEqual({ hikes: ['h1: rec 22'], routes: [] });
			expect(p.kept('rec')).toEqual(all);
			expect(p.shown('rec')).toEqual(between(from, to));
			expect(p.hike('h1')).toMatchObject({ startedAt: iso(at(from)), finishedAt: iso(at(to)), pending: false });
		}
	};

	it.each(ORDERS)('two phones, one moved before and one not, end with the same one hike: %s syncs first', async (_, aFirst) => {
		const before = split();
		const account = reach(await moved(before));
		// Moved by a build without this step: all is heard, and nothing joined, as the run failed in something.
		const old = await phone(account, before);
		account.net.photosBroken = true;
		await old.run();
		account.net.photosBroken = false;
		expect(old.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
		expect(account.hikeGets).toHaveLength(1);
		account.log.length = 0;
		const [a, b] = [await old.reopen(), await phone(account, before)];
		const was = account.hike('h1')!.updatedAt;
		await inTurn(a, b, aFirst);
		areOne(account, [a, b], '06:00', '08:00');
		expect(account.hike('h1')!.updatedAt).toBe(was);
		expect(account.log.filter((l) => l.startsWith('r2'))).toEqual([]);
	});

	it('a pair that reaches a phone after its first join is joined too, and one that is shared still is not', async () => {
		const account = reach(await moved(split()));
		const a = await phone(account);
		await a.sync();
		expect(a.library().hikes).toEqual(['h1: rec 22']);
		pass();
		// From a phone still on the build before this one: two more walks, split the same way, one of them shared.
		const DAY = 86_400_000;
		const later = (hikeId: string, recId: string, days: number, over: Partial<OldHike> = {}): Required<Before> => {
			const [{ hikes: [h], tracks: [t] }, on] = [split(over), (ms: number) => ms + days * DAY];
			const day = iso(on(at('06:00')))!.slice(0, 10);
			return {
				hikes: [{ ...h, id: hikeId, date: day, startedAt: iso(on(at('06:00'))), finishedAt: iso(on(at('08:00'))), updatedAt: iso(Date.now())! }],
				tracks: [{ ...t, id: recId, segments: [all.map((p): TrackPt => [p[0], p[1], p[2], on(p[3]!)])], startedAt: on(t.startedAt!), endedAt: on(t.endedAt!), addedAt: on(t.addedAt), updatedAt: iso(Date.now())! }]
			};
		};
		await sent(account, later('h2', 'rec2', 1));
		await sent(account, later('h3', 'rec3', 2, { visibility: 'FRIENDS' }));
		await a.sync();
		await a.sync();
		expect(a.library().hikes).toEqual(['h1: rec 22', 'h2: rec2 22', 'h3: none', 'rec3: rec3 22']);
		expect([...account.hikes.values()].filter((r) => !r.hike.deleted).map((r) => `${r.hike.id}: ${r.hike.line?.fileId ?? 'none'}`).sort()).toEqual(['h1: rec', 'h2: rec2', 'h3: none', 'rec3: rec3']);
		expect(a.shown('rec2').map((p) => p[3])).toEqual(between('06:00', '08:00').map((p) => p[3]! + DAY));
		expect(a.kept('rec2')).toHaveLength(22);
		// Another phone, that joined them all at once, has the same.
		const b = await phone(account);
		await b.sync();
		expect(b.library()).toEqual(a.library());
	});

	it.each(ORDERS)("an end the hiker moved on one phone is not put back by the other's join: %s syncs first", async (_, aFirst) => {
		const { account, a, b } = await both();
		await a.sync();
		pass();
		await a.movePart('h1', { from: null, to: at('07:00') });
		await inTurn(a, b, aFirst);
		areOne(account, [a, b], '06:00', '07:00');
	});

	describe('"Replace with this file" never makes a hike wider than it is here', () => {
		/** A walk shared with friends, on the account; what they see of it, and the hike's own times there. */
		const shared = async () => {
			const account = reach(fakeAccount());
			const a = await phone(account);
			const { id } = await a.walk(trackOf({ segments: [all] }));
			await a.updateHike(id, { visibility: 'FRIENDS' });
			await a.sync();
			pass();
			const seen = () => account.friendSees(id)!.line!.flat();
			const is = (from: string, to: string) => {
				expect(seen()).toEqual(flat2(between(from, to)));
				expect(a.shown(id)).toEqual(between(from, to));
				expect(a.kept(id)).toEqual(all);
				const h = account.hike(id)!;
				expect([h.startedAt, h.finishedAt, h.line!.startedAt, h.line!.endedAt].map((t) => Date.parse(t!))).toEqual([at(from), at(to), at(from), at(to)]);
				expect(a.hike(id)).toMatchObject({ startedAt: iso(at(from)), finishedAt: iso(at(to)), distanceM: h.distanceM, pending: false });
				expect(a.hike(id)!.syncError).toBeUndefined();
			};
			const replace = async (file: string) => {
				pass();
				await a.importFile(file, 'replace');
				pass();
				await a.run();
				await a.sync();
			};
			return { account, a, id, is, replace };
		};
		const asVersion4 = (file: string): string => {
			const f = JSON.parse(file);
			return JSON.stringify({ ...f, version: 4, hikes: f.hikes.map((h: { line: object }) => ({ ...h, line: { ...h.line, part: undefined } })) });
		};

		it.each([['as it was written', false], ['from a build that knew of no part', true]] as const)('a file from before a trim, %s, leaves the trim', async (_, old) => {
			const { account, a, id, is, replace } = await shared();
			const whole = await a.exportFile();
			await a.movePart(id, { from: at('06:30'), to: at('08:00') });
			await a.sync();
			is('06:30', '08:00');
			const { distanceM } = account.hike(id)!;
			const { part } = a.hike(id)!.line!;
			await replace(old ? asVersion4(whole) : whole);
			is('06:30', '08:00');
			expect(account.hike(id)!.distanceM).toBe(distanceM);
			// The very marks: nothing was moved.
			expect(a.hike(id)!.line!.part).toEqual(part);
		});

		it('a file whose part is the narrower brings it', async () => {
			const { a, id, is, replace } = await shared();
			await a.movePart(id, { from: at('07:00'), to: at('07:40') });
			const narrow = await a.exportFile();
			pass();
			await a.movePart(id, { from: at('06:30'), to: at('08:00') });
			await a.sync();
			is('06:30', '08:00');
			await replace(narrow);
			is('07:00', '07:40');
		});

		it('of a file cut shorter at one end and a hike cut shorter here at the other, each cut stays', async () => {
			const { a, id, is, replace } = await shared();
			await a.movePart(id, { from: at('06:30'), to: null });
			const file = await a.exportFile();
			pass();
			await a.movePart(id, { from: null, to: at('08:00') });
			await a.sync();
			is('06:00', '08:00');
			await replace(file);
			is('06:30', '08:00');
		});

		it('a hike that is the whole of its recording here takes the part the file has', async () => {
			const { a, id, is, replace } = await shared();
			await a.movePart(id, { from: at('06:30'), to: at('08:00') });
			const file = await a.exportFile();
			pass();
			await a.movePart(id, { from: null, to: null });
			await a.sync();
			is('06:00', '09:30');
			await replace(file);
			is('06:30', '08:00');
		});
	});

	it.each(ORDERS.flatMap((o) => [[...o, 'FRIENDS'], [...o, 'PUBLIC']] as const))('a shared hike is left split: %s syncs first (%s, %s)', async (_, aFirst, visibility) => {
		const { account, a, b } = await both({ visibility });
		const seen = () => expect(account.friendSees('h1')).toEqual({ title: 'Mine', line: null, distanceM: null });
		seen();
		for (const p of aFirst ? [a, b, a, b] : [b, a, b, a]) {
			await p.sync();
			seen();
			expect(account.friendSees('rec')).toBeNull();
		}
		for (const p of [a, b]) expect(p.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
		expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
		// Nor later, when it is the hiker's alone again.
		await a.updateHike('h1', { visibility: 'PRIVATE' });
		await inTurn(a, b, aFirst);
		for (const p of [a, b]) expect(p.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
	});

	it('a hike shared on another phone while its join waits to be sent is left split', async () => {
		const { account, a, b } = await both();
		account.fail.add('h1');
		await a.run();
		expect(a.hike('h1')!.line!.fileId).toBe('rec');
		account.fail.clear();
		await b.updateHike('h1', { visibility: 'FRIENDS' });
		await b.sync();
		for (const p of [a, b, a, b]) {
			pass();
			await p.sync();
			expect(account.friendSees('h1')).toEqual({ title: 'Mine', line: null, distanceM: null });
		}
		for (const p of [a, b]) expect(p.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
	});

	it.each(['is asked for its hikes', 'answers the join'])('a hike heard to be shared in the middle of its join is left split, and is never said to have a line held back: as the account %s', async (when) => {
		const before = split();
		const account = reach(await moved(before));
		let [gets, cut] = [0, false];
		// With no signal from then on.
		once(account, (method) => cut && method === 'GET', noSignal);
		once(account, (method, path) => (when.startsWith('answers') ? puts('h1')(method, path) : method === 'GET' && path === '/api/v2/hikes' && ++gets === 2), async (real) => {
			pass();
			sharedThere(account);
			const res = await real();
			cut = true;
			return res;
		});
		const a = await phone(account, before);
		await a.run();
		expect([cut, a.hike('h1')!.visibility]).toEqual([true, 'FRIENDS']);
		expect(a.hike('h1')).not.toHaveProperty('notTaken');
		await a.run();
		await a.sync();
		expect(a.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
		expect(a.hike('h1')).not.toHaveProperty('notTaken');
		expect(account.friendSees('h1')).toEqual(NO_LINE);
	});

	it('a join that could not be sent is made again with the next run', async () => {
		const { account, a, b } = await both();
		account.fail.add('h1');
		await a.run();
		expect(account.hike('rec')!.deleted).toBe(false);
		account.fail.clear();
		pass();
		await inTurn(a, b, true);
		areOne(account, [a, b], '06:00', '08:00');
	});

	it('an answer that never came: the account has the line, and the made hike goes with the next run', async () => {
		const before = split();
		const account = reach(await moved(before));
		const real = account.fetch;
		let cut = true;
		account.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = input instanceof Request ? input : new Request(input, init);
			const lose = cut && req.method === 'PUT' && req.url.endsWith('/api/v2/hikes/h1');
			const res = await real(req);
			if (!lose) return res;
			cut = false;
			throw new TypeError('Failed to fetch');
		}) as typeof fetch;
		const a = await phone(account, before);
		await a.run();
		expect(drawn(account)).toEqual(flat2(between('06:00', '08:00')));
		expect(account.hike('rec')!.deleted).toBe(false);
		await a.sync();
		areOne(account, [a], '06:00', '08:00');
	});

	it('a joined hike deleted before the account heard of the join: the recording is a hike again, and nothing of it is lost', async () => {
		const { account, a, b } = await both();
		account.fail.add('h1');
		await a.run();
		await a.deleteHike('h1');
		account.fail.clear();
		for (const p of [a, a, b, a]) { pass(); await p.run(); }
		expect(account.hike('h1')!.deleted).toBe(true);
		expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
		for (const p of [a, b]) {
			expect(p.library().hikes).toEqual(['rec: rec 22']);
			expect(p.kept('rec')).toEqual(all);
		}
	});

	it('a title changed on the other phone before the join was heard of there is kept, and so is the join', async () => {
		const { account, a, b } = await both();
		await b.updateHike('h1', { title: 'Renamed' });
		pass();
		await a.sync();
		await b.sync();
		await a.sync();
		for (const h of [a.hike('h1'), b.hike('h1'), account.hike('h1')]) expect(h).toMatchObject({ title: 'Renamed', line: { fileId: 'rec' } });
		expect(drawn(account)).toEqual(flat2(between('06:00', '08:00')));
	});

	/** The recording's hike on the account as trimmed by a phone that then did nothing more. */
	const trimmedThere = (account: FakeAccount, from: string | null, to: string | null) => {
		const { revision: _r, mapPictureCurrent: _m, part: _p, line, ...h } = account.hike('rec')!;
		const inside = between(from ?? '06:00', to ?? '09:30');
		account.putHike(me.id, 'rec', {
			...h, startedAt: iso(inside[0][3]), finishedAt: iso(inside.at(-1)![3]),
			line: { fileId: 'rec', source: 'RECORDED', startedAt: iso(inside[0][3]), endedAt: iso(inside.at(-1)![3]), bbox: line?.bbox ?? null, line: [flat2(inside)],
				part: { from: from && iso(at(from)), to: to && iso(at(to)), movedAt: iso(Date.now())! } }
		} as HikeWrite);
	};

	it.each(ORDERS)("the made hike's marks wider than the hike's finish: the join shows no more than the hike did: %s syncs first", async (_, aFirst) => {
		const { account, a, b } = await both();
		trimmedThere(account, null, null);
		pass();
		await inTurn(a, b, aFirst);
		areOne(account, [a, b], '06:00', '08:00');
	});

	it.each(ORDERS)('the made hike trimmed narrower: the join keeps the narrower end: %s syncs first', async (_, aFirst) => {
		const { account, a, b } = await both();
		trimmedThere(account, null, '07:00');
		pass();
		await inTurn(a, b, aFirst);
		areOne(account, [a, b], '06:00', '07:00');
	});

	it.each(ORDERS)("a trim of the recording's hike made on a phone that had not heard of the join still narrows the joined hike: %s syncs first", async (_, aFirst) => {
		const { account, a, b } = await both();
		await b.movePart('rec', { from: at('06:30'), to: null });
		pass();
		await inTurn(a, b, aFirst);
		await a.sync();
		areOne(account, [a, b], '06:30', '08:00');
	});

	it('the same, where the made hike is still to be deleted', async () => {
		const { account, a, b } = await both();
		await b.movePart('rec', { from: at('06:30'), to: null });
		pass();
		account.fail.add('rec');
		await a.run();
		expect(account.hike('h1')!.line!.fileId).toBe('rec');
		expect(account.hike('rec')!.deleted).toBe(false);
		account.fail.clear();
		pass();
		await b.sync();
		for (const p of [a, b, a]) { pass(); await p.sync(); }
		areOne(account, [a, b], '06:30', '08:00');
	});

	it.each(['before the account has the line', 'after it, before the made hike is deleted'])('a trim of the made hike that reaches the account in the middle of the join: %s', async (when) => {
		const before = split();
		const account = reach(await moved(before));
		const real = account.fetch;
		let waits = true;
		account.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = input instanceof Request ? input : new Request(input, init);
			const now = waits && req.method === 'PUT' && req.url.endsWith('/api/v2/hikes/h1');
			if (!now) return real(req);
			waits = false;
			if (when.startsWith('before')) trimmedThere(account, '06:30', null);
			pass();
			const res = await real(req);
			if (when.startsWith('after')) trimmedThere(account, '06:30', null);
			pass();
			return res;
		}) as typeof fetch;
		const a = await phone(account, before);
		await a.sync();
		areOne(account, [a], '06:30', '08:00');
		const order = account.hikePuts.map((p) => `${p.id}${p.body.deleted ? ' gone' : ''}`);
		expect(order).toEqual(['h1', 'h1', 'rec gone']);
	});

	it('the whole recording is what the account keeps in storage, and no more than the part is in any write', async () => {
		const { account, a } = await both();
		await a.sync();
		const { decodeTrackFile } = await import('$lib/tracks/file');
		expect((await decodeTrackFile(account.objects.get(account.key(me.id, 'rec'))!)).segments.flat()).toHaveLength(22);
		for (const { body } of account.hikePuts) expect(body.line?.line?.flat() ?? []).not.toContainEqual(flat2(all)[13]);
	});

	/** Answers what `when` picks as `then` says, the first time. */
	const once = (account: FakeAccount, when: (method: string, path: string) => boolean, then: (real: () => Promise<Response>) => Promise<Response>) => {
		const real = account.fetch;
		let waits = true;
		account.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const req = input instanceof Request ? input : new Request(input, init);
			if (!waits || !when(req.method, new URL(req.url).pathname)) return real(req);
			waits = false;
			return then(() => real(req));
		}) as typeof fetch;
	};
	const puts = (id: string) => (method: string, path: string) => method === 'PUT' && path === `/api/v2/hikes/${id}`;
	const noSignal = async (): Promise<Response> => { throw new TypeError('Failed to fetch'); };
	const safe = (account: FakeAccount, phones: Phone[]) => {
		expect(account.objects.has(account.key(me.id, 'rec'))).toBe(true);
		for (const p of phones) expect(p.kept('rec')).toEqual(all);
	};
	const puttings = (account: FakeAccount) => account.hikePuts.map((p) => `${p.id}${p.body.deleted ? ' gone' : p.body.line ? ' with the line' : ''}`);
	/** Shared on a phone that has not heard of a line, which sends it now. */
	const sharedThere = (account: FakeAccount) => {
		const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...h } = account.hike('h1')!;
		account.putHike(me.id, 'h1', { ...h, visibility: 'FRIENDS', shareConfirmed: true, updatedAt: iso(Date.now())!, knowsNoLine: true } as HikeWrite);
	};
	const NO_LINE = { title: 'Mine', line: null, distanceM: null };

	describe('the join waits to be sent', () => {
		const waiting = async (how: string, phones: 1 | 2 = 2) => {
			const before = split();
			const account = reach(await moved(before));
			if (how === 'no signal') once(account, puts('h1'), noSignal);
			else account.fail.add('h1');
			const a = await phone(account, before);
			const b = phones === 2 ? await phone(account, before) : null;
			await a.run();
			expect(a.hike('h1')!.line!.fileId).toBe('rec');
			expect(account.hike('h1')!.line).toBeNull();
			return { account, a, b };
		};

		it.each(['the send failed', 'no signal'])('the hike made for the recording, deleted meanwhile, takes nothing with it, on one phone: %s', async (how) => {
			const { account, a } = await waiting(how, 1);
			await a.deleteHike('rec');
			account.fail.clear();
			pass();
			await a.run();
			pass();
			await a.sync();
			areOne(account, [a], '06:00', '08:00');
			expect(puttings(account).indexOf('rec gone')).toBeGreaterThan(puttings(account).lastIndexOf('h1 with the line'));
		});

		it.each(ORDERS.flatMap((o) => [[...o, 'the send failed'], [...o, 'no signal']] as const))('the same on two phones: %s syncs first (%s, %s)', async (_, aFirst, how) => {
			const { account, a, b } = await waiting(how);
			await a.deleteHike('rec');
			account.fail.clear();
			pass();
			await inTurn(a, b!, aFirst);
			await a.sync();
			areOne(account, [a, b!], '06:00', '08:00');
		});

		it('its deletion is not sent before the account has answered with the line on the other, though the hiker moved that one', async () => {
			const { account, a } = await waiting('the send failed', 1);
			await a.movePart('h1', { from: null, to: at('07:00') });
			await a.deleteHike('rec');
			pass();
			await a.run();
			expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
			safe(account, [a]);
			account.fail.clear();
			vi.setSystemTime(Date.now() + 3600_000);
			await a.sync();
			await a.sync();
			areOne(account, [a], '06:00', '07:00');
		});

		it('the hike made for the recording is not listed, counted or exported while it has no line', async () => {
			const { account, a } = await waiting('the send failed', 1);
			expect([a.listed(), a.walked(), await a.exported()]).toEqual([['h1'], ['h1'], ['h1']]);
			expect(a.counts()).toEqual({ pendingCount: 1, errorCount: 0 });
			// Nor once the account has the line, where its deletion cannot be sent.
			account.fail.clear();
			account.fail.add('rec');
			pass();
			await a.run();
			expect(account.hike('h1')!.line!.fileId).toBe('rec');
			expect(a.listed()).toEqual(['h1']);
		});

		it('it is not listed where the run ends just after it was heard of without its line', async () => {
			const before = split();
			const account = reach(await moved(before));
			once(account, puts('h1'), async (real) => { const res = await real(); account.net.photosBroken = true; return res; });
			const a = await phone(account, before);
			await a.run();
			expect(a.hike('rec')).toMatchObject({ deleted: false, line: null });
			expect(a.listed()).toEqual(['h1']);
			account.net.photosBroken = false;
			await a.sync();
			areOne(account, [a], '06:00', '08:00');
		});

		it('it is not listed after a sync has written it either, and is listed again when the two are left split', async () => {
			const { account, a } = await waiting('the send failed', 1);
			const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...rec } = account.hike('rec')!;
			account.fail.add('h1');
			account.putHike(me.id, 'rec', { ...rec, routeFirst: true, updatedAt: iso(Date.now())! } as HikeWrite);
			pass();
			await a.run();
			expect(a.listed()).toEqual(['h1']);
			account.fail.clear();
			sharedThere(account);
			pass();
			await a.run();
			await a.run();
			expect(a.listed()).toEqual(['h1', 'rec']);
			expect(a.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
		});

		it('refused by the account, the two are as they were and are not tried again', async () => {
			const before = split();
			const account = reach(await moved(before));
			account.refuse.add('h1');
			const a = await phone(account, before);
			await a.run();
			account.refuse.clear();
			const sent = account.hikePuts.length;
			for (let i = 0; i < 3; i++) { pass(); await a.sync(); }
			expect(account.hikePuts).toHaveLength(sent);
			expect(a.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
			expect(a.listed()).toEqual(['h1', 'rec']);
			expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
			safe(account, [a]);
		});

		it.each(['between the join and the pull', 'after the made hike is marked deleted'])('closed %s, the next start finishes it', async (when) => {
			const before = split();
			const account = reach(await moved(before));
			let gets = 0;
			once(account, (method, path) => (when.startsWith('after') ? puts('rec')(method, path) : method === 'GET' && path === '/api/v2/hikes' && ++gets === 2), noSignal);
			const a = await phone(account, before);
			await a.run();
			expect([a.hike('h1')!.line!.fileId, a.hike('rec')!.deleted, account.hike('rec')!.deleted]).toEqual(['rec', when.startsWith('after'), false]);
			const again = await a.reopen();
			await again.sync();
			areOne(account, [again], '06:00', '08:00');
		});

		it.each(ORDERS)('of two trims made before it is sent the narrower is kept, though the recording was cut later on a third phone: %s syncs first', async (_, aFirst) => {
			const { account, a, b } = await both();
			account.fail.add('h1');
			await a.run();
			await b.run();
			pass();
			await b.movePart('h1', { from: null, to: at('06:30') });
			pass();
			await a.movePart('h1', { from: null, to: at('06:50') });
			pass();
			trimmedThere(account, null, '07:10');
			account.fail.clear();
			vi.setSystemTime(Date.now() + 3600_000);
			for (const p of aFirst ? [a, b, a, b] : [b, a, b, a]) { pass(); await p.run(); }
			await a.sync();
			await b.sync();
			areOne(account, [a, b], '06:00', '06:30');
		});
	});

	describe('on a phone that has not heard of the join', () => {
		it('the hiker’s hike deleted there is not: it is back with its line and says why, and goes when it is deleted again', async () => {
			const { account, a, b } = await both();
			await a.sync();
			const was = structuredClone(account.hike('h1'));
			pass();
			await b.deleteHike('h1');
			await b.sync();
			expect(account.hikePuts.at(-1)!.body).toMatchObject({ deleted: true, knowsNoLine: true });
			expect(account.hike('h1')).toEqual(was);
			expect(b.hike('h1')).toMatchObject({ deleted: false, notTaken: 'deletion' });
			await a.sync();
			await b.sync();
			areOne(account, [a, b], '06:00', '08:00');
			expect(b.hike('h1')!.notTaken).toBe('deletion');
			pass();
			await b.deleteHike('h1');
			safe(account, []);
			await b.sync();
			expect(account.hikePuts.at(-1)!.body).not.toHaveProperty('knowsNoLine');
			await a.sync();
			expect(account.hike('h1')!.deleted).toBe(true);
			expect(account.objects.size).toBe(0);
			for (const p of [a, b]) expect([p.library().hikes, p.listed()]).toEqual([[], []]);
		});

		it('a photo still to be sent is on it when it is back, though its deletion could not be sent at first', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			await a.sync();
			pass();
			const id = await b.addPhoto('h1', all[3]);
			await b.deleteHike('h1');
			account.fail.add('h1');
			await b.run();
			account.fail.clear();
			pass();
			await b.sync();
			expect(b.photosOn('h1')).toEqual([id]);
			expect(account.photos.get(id)).toMatchObject({ hikeId: 'h1', deleted: false });
		});

		it('the hiker’s hike deleted there and sent before the join: the recording’s own hike stays, on both', async () => {
			const { account, a, b } = await both();
			pass();
			await b.deleteHike('h1');
			await inTurn(a, b, false);
			expect(account.hike('h1')!.deleted).toBe(true);
			expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
			safe(account, [a, b]);
			for (const p of [a, b]) expect(p.listed()).toEqual(['rec']);
		});

		it.each(ORDERS)('the hiker’s hike deleted there while the join waits on the other: %s syncs first', async (_, aFirst) => {
			const { account, a, b } = await both();
			account.fail.add('h1');
			await a.run();
			account.fail.clear();
			pass();
			await b.deleteHike('h1');
			for (const p of aFirst ? [a, b, a, b] : [b, a, b, a]) { pass(); await p.run(); }
			safe(account, [a, b]);
			for (const p of [a, b]) expect(p.listed()).toEqual(aFirst ? ['h1'] : ['rec']);
			if (aFirst) areOne(account, [a, b], '06:00', '08:00');
		});

		it('the joined hike deleted on one phone after an answer that never came, and the recording on show there is not an empty hike', async () => {
			const before = split();
			const account = reach(await moved(before));
			account.fail.add('h1');
			const a = await phone(account, before);
			await a.run();
			await a.deleteHike('h1');
			expect(a.listed()).toEqual([]);
			account.fail.clear();
			pass();
			await a.run();
			expect(a.library().hikes).toEqual(['rec: rec 22']);
			expect(a.listed()).toEqual(['rec']);
			safe(account, [a]);
		});

		it('a deletion made there after a join that was taken apart again knows of no line', async () => {
			const before = split();
			const account = reach(await moved(before));
			// The account has the line and its answer is lost; the next run ends before it has heard.
			once(account, puts('h1'), async (real) => { await real(); return noSignal(); });
			let cut = false;
			once(account, (method, path) => cut && method === 'GET' && path === '/api/v2/hikes', noSignal);
			const a = await phone(account, before);
			await a.run();
			expect(account.hike('h1')!.line!.fileId).toBe('rec');
			cut = true;
			await a.run();
			expect(a.hike('h1')!.line).toBeNull();
			pass();
			await a.deleteHike('h1');
			await a.sync();
			await a.sync();
			areOne(account, [a], '06:00', '08:00');
			expect(a.hike('h1')!.notTaken).toBe('deletion');
		});

		it('the hiker’s hike shared there stays as it was and says why; shared again it is, line and all', async () => {
			const { account, a, b } = await both();
			await a.sync();
			pass();
			await b.updateHike('h1', { visibility: 'FRIENDS' });
			await b.sync();
			expect(account.friendSees('h1')).toBeNull();
			expect(b.hike('h1')).toMatchObject({ visibility: 'PRIVATE', notTaken: 'sharing', line: { fileId: 'rec' } });
			await a.sync();
			await b.sync();
			expect(account.friendSees('h1')).toBeNull();
			areOne(account, [a, b], '06:00', '08:00');
			pass();
			await b.updateHike('h1', { visibility: 'FRIENDS' });
			expect(b.hike('h1')).not.toHaveProperty('notTaken');
			await b.sync();
			expect(account.friendSees('h1')!.line!.flat()).toEqual(flat2(between('06:00', '08:00')));
		});

		it('the hiker’s hike shared there and sent before the join is left split', async () => {
			const { account, a, b } = await both();
			pass();
			await b.updateHike('h1', { visibility: 'FRIENDS' });
			for (const p of [b, a, b, a]) {
				await p.sync();
				expect(account.friendSees('h1')).toEqual(NO_LINE);
			}
			for (const p of [a, b]) expect(p.listed()).toEqual(['h1', 'rec']);
			safe(account, [a, b]);
		});

		it.each(ORDERS)('the hiker’s hike shared between the other phone’s pull and its sending of the join is left split: then %s syncs first', async (_, aFirst) => {
			const before = split();
			const account = reach(await moved(before));
			once(account, puts('h1'), async (real) => { pass(); sharedThere(account); pass(); return real(); });
			const [a, b] = [await phone(account, before), await phone(account, before)];
			await a.run();
			expect(account.friendSees('h1')).toEqual(NO_LINE);
			for (const p of aFirst ? [a, b, a, b] : [b, a, b, a]) {
				pass();
				await p.sync();
				expect(account.friendSees('h1')).toEqual(NO_LINE);
			}
			for (const p of [a, b]) expect(p.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
			for (const p of [a, b]) expect(p.hike('h1')).not.toHaveProperty('notTaken');
			expect(account.log.filter((l) => l.startsWith('r2put'))).toEqual([]);
			safe(account, [a, b]);
		});

		it.each(ORDERS)('the join waiting with a trim on one phone, and the hike shared on the other: %s syncs first', async (_, aFirst) => {
			const { account, a, b } = await both();
			account.fail.add('h1');
			await a.run();
			pass();
			await a.movePart('h1', { from: null, to: at('07:00') });
			account.fail.clear();
			pass();
			await b.updateHike('h1', { visibility: 'FRIENDS' });
			vi.setSystemTime(Date.now() + 3600_000);
			for (const p of aFirst ? [a, b, a, b] : [b, a, b, a]) {
				pass();
				await p.sync();
				// The join was there first: the hike is one, and not shared. Else it is shared, and split.
				expect(account.friendSees('h1')).toEqual(aFirst ? null : NO_LINE);
			}
			if (aFirst) areOne(account, [a, b], '06:00', '07:00');
			else for (const p of [a, b]) expect(p.library().hikes).toEqual(['h1: none', 'rec: rec 22']);
			safe(account, [a, b]);
		});
	});

	it('a recording deleted in the app of before, which pairs with a hike, is deleted and not joined', async () => {
		const before = split();
		const account = reach(await moved(before));
		const [a, b] = [await phone(account, before), await phone(account, { ...before, tracks: [{ ...before.tracks[0], segments: [], deleted: true, pending: true }] })];
		await inTurn(a, b, false);
		for (const p of [a, b]) {
			expect(p.library().hikes).toEqual(['h1: none']);
			expect(p.hike('h1')).not.toHaveProperty('notTaken');
		}
		expect([account.hike('rec')!.deleted, account.hike('h1')!.line, account.objects.size]).toEqual([true, null, 0]);
	});

	describe('a line that came from a file, for a hike shared without one meanwhile', () => {
		const SAYS = "This hike's line wasn't sent, because the hike has been shared from another of your devices since: sharing it again shows its line too.";
		/** The joined hike in a file of a phone whose join waits, read on a new phone; and the hike shared on the account. */
		const imported = async () => {
			const before = split();
			const account = reach(await moved(before));
			account.fail.add('h1');
			const a = await phone(account, before);
			await a.run();
			const file = await a.exportFile();
			account.fail.clear();
			const c = await phone(account);
			await c.importFile(file);
			expect(c.hike('h1')).toMatchObject({ visibility: 'PRIVATE', line: { fileId: 'rec' } });
			pass();
			sharedThere(account);
			pass();
			return { account, a, c };
		};
		const sent = (account: FakeAccount) => account.log.filter((l) => /^(upload|r2put)/.test(l)).length;

		it('is not sent until the hike is shared again on that phone', async () => {
			const { account, c } = await imported();
			await c.run();
			expect(account.friendSees('h1')).toMatchObject({ line: null });
			const [uploads, lines] = [sent(account), account.hikePuts.filter((p) => p.id === 'h1' && p.body.line).length];
			for (let i = 0; i < 3; i++) {
				vi.setSystemTime(Date.now() + 3600_000);
				await c.run();
				expect(account.friendSees('h1')).toEqual(NO_LINE);
			}
			expect([sent(account), account.hikePuts.filter((p) => p.id === 'h1' && p.body.line).length]).toEqual([uploads, lines]);
			expect(c.hike('h1')).toMatchObject({ visibility: 'FRIENDS', line: { fileId: 'rec' }, pending: false });
			expect(c.words('h1')).toBe(SAYS);
			// What is only here is counted.
			expect(c.counts()).toEqual({ pendingCount: 1, errorCount: 0 });
			safe(account, [c]);

			// Changed in another way it stays so, and what is measured on the line is not sent either.
			await c.updateHike('h1', { notes: 'windy' });
			await c.run();
			expect(account.hike('h1')!.notes).toBe('windy');
			expect(account.hikePuts.at(-1)!.body).toMatchObject({ distanceM: null });
			expect(account.hikePuts.at(-1)!.body.summary).toBeUndefined();
			expect(account.friendSees('h1')).toEqual(NO_LINE);
			expect(c.words('h1')).toBe(SAYS);
			await c.movePart('h1', { from: null, to: at('07:30') });
			await c.readNotTaken('h1');
			await c.run();
			expect([c.words('h1'), account.friendSees('h1')]).toEqual([SAYS, NO_LINE]);

			// As "Share its line" does.
			pass();
			await c.shareLine('h1');
			expect(c.words('h1')).toBeUndefined();
			await c.sync();
			expect(account.friendSees('h1')!.line!.flat()).toEqual(flat2(between('06:00', '07:30')));
			expect(c.hike('h1')!.line).not.toHaveProperty('held');
			safe(account, [c]);
		});

		it.each(['merge', 'replace'] as const)('is held back still after the phone reads its own export in (%s)', async (mode) => {
			const { account, c } = await imported();
			await c.run();
			expect(c.hike('h1')!.line!.held).toBe('shared');
			const file = await c.exportFile();
			expect(file).not.toContain('"held"');
			pass();
			await c.importFile(file, mode);
			expect(c.hike('h1')).toMatchObject({ visibility: 'FRIENDS', line: { fileId: 'rec', held: 'shared' } });
			expect(c.words('h1')).toBe(SAYS);
			const lines = account.hikePuts.filter((p) => p.id === 'h1' && p.body.line).length;
			for (let i = 0; i < 3; i++) {
				vi.setSystemTime(Date.now() + 3600_000);
				await c.run();
				expect(account.friendSees('h1')).toEqual(NO_LINE);
			}
			expect(account.hikePuts.filter((p) => p.id === 'h1' && p.body.line)).toHaveLength(lines);
			expect(c.words('h1')).toBe(SAYS);
			safe(account, [c]);
			// The button still shares it.
			pass();
			await c.shareLine('h1');
			await c.sync();
			expect(account.friendSees('h1')!.line!.flat()).toEqual(flat2(between('06:00', '08:00')));
		});

		it('the same where its write could not be sent and the sharing was heard of first', async () => {
			const { account, c } = await imported();
			account.fail.add('h1');
			await c.run();
			account.fail.clear();
			for (let i = 0; i < 3; i++) {
				vi.setSystemTime(Date.now() + 3600_000);
				await c.run();
				expect(account.friendSees('h1')).toEqual(NO_LINE);
				// Though its file is there.
				expect([c.hike('h1')!.line!.uploaded, c.counts()]).toEqual([true, { pendingCount: 1, errorCount: 0 }]);
			}
			expect(c.words('h1')).toBe(SAYS);
		});

		it.each(['this phone', 'another'])('goes once the hike is the hiker’s alone again, by %s, and the recording’s own hike can then be deleted', async (by) => {
			const { account, a, c } = await imported();
			await c.run();
			await a.run();
			await a.run();
			pass();
			await c.deleteHike('rec');
			await c.run();
			expect([account.hike('rec')!.deleted, c.words('h1')]).toEqual([false, SAYS]);
			pass();
			const p = by === 'another' ? a : c;
			await p.updateHike('h1', { visibility: 'PRIVATE' });
			await p.run();
			pass();
			await c.run();
			expect([c.words('h1'), c.hike('h1')!.line!.held]).toEqual([undefined, undefined]);
			pass();
			await c.sync();
			expect(account.hike('h1')).toMatchObject({ visibility: 'PRIVATE', line: { fileId: 'rec' } });
			expect(drawn(account)).toEqual(flat2(between('06:00', '08:00')));
			expect(account.friendSees('h1')).toBeNull();
			expect(account.hike('rec')!.deleted).toBe(true);
			safe(account, [c]);
			await c.updateHike('h1', { visibility: 'FRIENDS' });
			await c.sync();
			expect(account.friendSees('h1')!.line!.flat()).toEqual(flat2(between('06:00', '08:00')));
		});

		it('once the account has the line from another phone, it is held back no more', async () => {
			const account = reach(fakeAccount());
			const a = await phone(account);
			account.net.r2Put = 503;
			const line = trackOf({ segments: [all] });
			const { id } = await a.walk(line);
			await a.updateHike(id, { visibility: 'PRIVATE' });
			await a.run();
			const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...h } = account.hike(id)!;
			pass();
			account.putHike(me.id, id, { ...h, visibility: 'FRIENDS', updatedAt: iso(Date.now())!, knowsNoLine: true } as HikeWrite);
			await a.run();
			expect([a.words(id), a.hike(id)!.line!.held]).toEqual([SAYS, 'shared']);
			account.putFile(me.id, id, await encodeTrackFile({ ...line, name: 'Walk' } as SavedTrack));
			pass();
			account.putHike(me.id, id, {
				...h, visibility: 'FRIENDS', updatedAt: iso(Date.now())!,
				line: { fileId: id, source: 'RECORDED', startedAt: h.startedAt, endedAt: h.finishedAt, bbox: null, line: [flat2(all)] }
			} as HikeWrite);
			account.net.r2Put = 200;
			vi.setSystemTime(Date.now() + 3600_000);
			// Its points go up with the run after the one that heard.
			await a.run();
			await a.sync();
			expect(a.words(id)).toBeUndefined();
			expect(a.hike(id)!.line).not.toHaveProperty('held');
		});

		it.each([['recorded, the hiker’s alone', false, 22], ['logged by hand, whose sharing nobody had confirmed', true, 2]])('the same for a hike whose file could not go up: one %s', async (_, byHand, points) => {
			const account = reach(fakeAccount());
			const [a, b] = [await phone(account), await phone(account)];
			account.net.r2Put = 503;
			const { id } = byHand ? await a.record('Up') : await a.walk(trackOf({ segments: [all] }));
			if (!byHand) await a.updateHike(id, { visibility: 'PRIVATE' });
			expect(a.hike(id)!.visibility).toBe(byHand ? 'FRIENDS' : 'PRIVATE');
			await a.run();
			await b.sync();
			pass();
			await b.updateHike(id, { visibility: 'FRIENDS' });
			await b.sync();
			vi.setSystemTime(Date.now() + 3600_000);
			await a.run();
			const tried = sent(account);
			account.net.r2Put = 200;
			for (let i = 0; i < 3; i++) {
				vi.setSystemTime(Date.now() + 3600_000);
				await a.run();
				expect(account.friendSees(id)).toMatchObject({ line: null });
				expect(a.counts()).toEqual({ pendingCount: 1, errorCount: 0 });
			}
			expect(sent(account)).toBe(tried);
			expect(a.words(id)).toBe(SAYS);
			expect(a.kept(id)).toHaveLength(points);
			// The hiker's alone again: its file goes up, as of any hike of theirs.
			await a.updateHike(id, { visibility: 'PRIVATE' });
			await a.run();
			expect(a.words(id)).toBeUndefined();
			await a.run();
			await a.sync();
			expect(account.objects.has(account.key(me.id, id))).toBe(true);
			expect([account.hike(id)!.line!.fileId, account.friendSees(id)]).toEqual([id, null]);
			await a.updateHike(id, { visibility: 'FRIENDS' });
			await a.sync();
			expect(account.friendSees(id)!.line!.flat()).toHaveLength(points);
		});
	});

	it('a recording whose file could not be downloaded is joined once it is', async () => {
		const account = reach(await moved(split()));
		const a = await phone(account);
		account.net.r2Get = 503;
		await a.run();
		expect(a.library().hikes).toEqual(['h1: none', 'rec: rec 0']);
		account.net.r2Get = 200;
		await a.sync();
		await a.sync();
		areOne(account, [a], '06:00', '08:00');
	});

	describe('what is written in the hike made for the recording', () => {
		const named = (name: string, over: Partial<OldHike> = {}) => { const b = split(over); return { ...b, tracks: [{ ...b.tracks[0], name }] }; };

		it.each(ORDERS)('its title goes to a hike that has none: %s syncs first', async (_, aFirst) => {
			const before = named('Up the ridge', { title: '', routeId: 'r1' });
			const account = reach(await moved(before));
			const [a, b] = [await phone(account, before), await phone(account, before)];
			await inTurn(a, b, aFirst);
			for (const h of [a.hike('h1'), b.hike('h1'), account.hike('h1')]) expect(h).toMatchObject({ title: 'Up the ridge', line: { fileId: 'rec' } });
			expect(account.hike('rec')!.deleted).toBe(true);
		});

		it.each([['one the app gave', 'Track 21 Dec 2026', '', ''], ['where the hike has its own', 'Up the ridge', 'Mine', 'Mine']])('its title does not: %s', async (_, name, title, is) => {
			const before = named(name, { title, routeId: 'r1' });
			const account = reach(await moved(before));
			const a = await phone(account, before);
			await a.sync();
			expect(account.hike('h1')).toMatchObject({ title: is, line: { fileId: 'rec' } });
		});

		it.each([['', 'the gate was shut'], ['windy', 'windy\n\nthe gate was shut']])('a note written in it on a phone that had not heard of the join goes below the hike’s own (%j)', async (own, is) => {
			const { account, a, b } = await both({ notes: own });
			await a.sync();
			pass();
			await b.updateHike('rec', { notes: 'the gate was shut' });
			await b.sync();
			await a.sync();
			for (const h of [a.hike('h1'), b.hike('h1'), account.hike('h1')]) expect(h).toMatchObject({ notes: is, line: { fileId: 'rec' } });
			areOne(account, [a, b], '06:00', '08:00');
			expect(b.hike('rec')).not.toHaveProperty('left');
			await b.sync();
			expect(account.hike('h1')!.notes).toBe(is);
		});

		it('so do a description and a review', async () => {
			const { account, a, b } = await both();
			await a.sync();
			pass();
			await b.updateHike('rec', { description: 'Up and back' });
			await b.review('rec', { enjoyment: 4 });
			await b.sync();
			expect(account.hike('h1')).toMatchObject({ description: 'Up and back', review: { enjoyment: 4 } });
		});

		it('a note that reaches the account before its hike is deleted goes along too, and that is deleted only then', async () => {
			const before = split({ notes: 'windy' });
			const account = reach(await moved(before));
			once(account, puts('h1'), async (real) => {
				const res = await real();
				const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...rec } = account.hike('rec')!;
				pass();
				account.putHike(me.id, 'rec', { ...rec, notes: 'the gate was shut', updatedAt: iso(Date.now())! } as HikeWrite);
				pass();
				return res;
			});
			const a = await phone(account, before);
			await a.sync();
			await a.sync();
			expect(account.hike('h1')!.notes).toBe('windy\n\nthe gate was shut');
			areOne(account, [a], '06:00', '08:00');
			expect(puttings(account).at(-1)).toBe('rec gone');
		});

		it('a note sent before the join leaves the two as they are', async () => {
			const { account, a, b } = await both();
			await b.updateHike('rec', { notes: 'the gate was shut' });
			pass();
			await inTurn(a, b, false);
			expect(account.hike('rec')).toMatchObject({ notes: 'the gate was shut', line: { fileId: 'rec' } });
			for (const p of [a, b]) expect(p.listed()).toEqual(['h1', 'rec']);
		});

		it('a photo put on it on a phone that had not heard of the join is on the hike, on both phones and the account', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[3]);
			await b.sync();
			await a.sync();
			expect(account.photos.get(id)).toMatchObject({ hikeId: 'h1', deleted: false });
			for (const p of [a, b]) expect([p.photosOn('h1'), p.photosOn('rec')]).toEqual([[id], []]);
			expect(b.photo(id)).toMatchObject({ pending: false, uploaded: true, hasFull: true });
			areOne(account, [a, b], '06:00', '08:00');
		});

		it('a photo taken after the hike ended comes along without a place', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[20]);
			await b.sync();
			expect(b.photo(id)).toMatchObject({ hikeId: 'h1', pin: null });
		});

		it('the same where the hike was written in as well', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[3]);
			await b.updateHike('rec', { notes: 'the gate was shut' });
			await b.sync();
			expect(account.photos.get(id)).toMatchObject({ hikeId: 'h1', deleted: false });
			expect(account.hike('h1')!.notes).toBe('the gate was shut');
		});

		it('a photo and a note wait while the hike they are for could not be sent, and has not been heard of, and go to it then', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[3]);
			await b.updateHike('rec', { notes: 'the gate was shut' });
			await b.updateHike('h1', { description: 'x' });
			account.fail.add('h1');
			await b.run();
			// Not sent in this one, which fails in nothing.
			await b.run();
			expect([b.hike('h1')!.line, b.hike('rec')!.deleted]).toEqual([null, true]);
			expect(b.photosOn('rec')).toEqual([id]);
			account.fail.clear();
			pass();
			await b.sync();
			expect(account.photos.get(id)).toMatchObject({ hikeId: 'h1', deleted: false });
			expect(account.hike('h1')).toMatchObject({ notes: 'the gate was shut', line: { fileId: 'rec' } });
		});

		/** What a friend can see that was written or put in the recording's own hike. */
		const shownToFriends = (account: FakeAccount) => {
			const open = [...account.hikes.values()].map((r) => r.hike).filter((h) => account.friendSees(h.id));
			return [...open.flatMap((h) => [h.description, h.review].filter(Boolean)), ...[...account.photos.values()].filter((p) => !p.deleted && open.some((h) => h.id === p.hikeId)).map((p) => p.id)];
		};
		const SEEN_BY = [['FRIENDS'], ['PUBLIC']] as const;

		it.each(ORDERS.flatMap((o) => SEEN_BY.map((v) => [...o, ...v] as const)))('a photo, a description and a review stay the hiker’s alone where the hike is shared by now: %s syncs first (%s, %s)', async (_, aFirst, visibility) => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			// After the hike's finish.
			const id = await b.addPhoto('rec', all[20]);
			if (visibility === 'FRIENDS') await b.updateHike('rec', { description: 'Home by the back gate' });
			else await b.review('rec', { enjoyment: 4, note: 'Left the car at ours' });
			pass();
			if (!aFirst) await b.sync();
			await a.sync();
			pass();
			await a.updateHike('h1', { visibility });
			await a.sync();
			for (const p of [b, a, b, a]) {
				pass();
				await p.sync();
				expect(shownToFriends(account)).toEqual([]);
			}
			const mine = [...account.hikes.values()].map((r) => r.hike).filter((h) => !h.deleted && h.id !== 'h1');
			expect(mine).toHaveLength(1);
			const wrote = visibility === 'FRIENDS' ? { description: 'Home by the back gate' } : { review: { enjoyment: 4, note: 'Left the car at ours' } };
			const its = { ...wrote, title: 'Hike 21 Dec 2026', date: '2026-12-21', visibility: 'PRIVATE', startedAt: expect.stringContaining('2026-12-21T06:00'), finishedAt: expect.stringContaining('2026-12-21T09:30') };
			expect(mine[0]).toMatchObject({ ...its, line: aFirst ? null : { fileId: 'rec' } });
			expect(account.photos.get(id)).toMatchObject({ hikeId: mine[0].id, deleted: false });
			expect(account.hike('h1')).toMatchObject({ visibility, line: aFirst ? { fileId: 'rec' } : null });
			for (const p of [a, b]) {
				expect(p.hike(mine[0].id)).toMatchObject({ ...its, pending: false });
				expect([p.photosOn(mine[0].id), p.photosOn('h1'), p.photosOn('rec').length]).toEqual([[id], [], aFirst ? 0 : 1]);
				expect(p.listed()).toEqual(['h1', mine[0].id].sort());
			}
			safe(account, [a, b]);
		});

		it.each(['photo', 'description', 'review'])('so does each of them alone: a %s', async (what) => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			if (what === 'photo') await b.addPhoto('rec', all[3]);
			else if (what === 'description') await b.updateHike('rec', { description: 'Home by the back gate' });
			else await b.review('rec', { enjoyment: 4 });
			await a.sync();
			pass();
			await a.updateHike('h1', { visibility: 'FRIENDS' });
			await a.sync();
			pass();
			await b.sync();
			expect(shownToFriends(account)).toEqual([]);
			expect(b.listed()).toHaveLength(2);
		});

		it('a note alone goes to the hike though it is shared, as a note never is', async () => {
			const { account, a, b } = await both();
			await b.updateHike('rec', { notes: 'the gate was shut' });
			await a.sync();
			pass();
			await a.updateHike('h1', { visibility: 'FRIENDS' });
			await a.sync();
			pass();
			await b.sync();
			expect(account.hike('h1')).toMatchObject({ notes: 'the gate was shut', visibility: 'FRIENDS', line: { fileId: 'rec' } });
			expect(b.listed()).toEqual(['h1']);
			expect(b.hike('rec')).not.toHaveProperty('left');
		});

		it('shared elsewhere just before what was carried is sent, the hike gets none of it, and it is not lost', async () => {
			const before = split();
			const account = reach(await moved(before));
			account.net.photoStorage = true;
			let armed = false;
			once(account, (method, path) => armed && puts('h1')(method, path), async (real) => {
				pass();
				const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...h } = account.hike('h1')!;
				account.putHike(me.id, 'h1', { ...h, visibility: 'FRIENDS', updatedAt: iso(Date.now())! } as HikeWrite);
				return real();
			});
			const [a, b] = [await phone(account, before), await phone(account, before)];
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[20]);
			await b.updateHike('rec', { description: 'Home by the back gate' });
			armed = true;
			await b.sync();
			expect(account.friendSees('h1')).not.toBeNull();
			expect(shownToFriends(account)).toEqual([]);
			const own = [...account.hikes.values()].map((r) => r.hike).find((h) => !h.deleted && h.id !== 'h1')!;
			expect(own).toMatchObject({ description: 'Home by the back gate', visibility: 'PRIVATE' });
			expect(account.photos.get(id)).toMatchObject({ hikeId: own.id });
		});

		it('the same where the hiker changes the hike as it is on its way: the photo waits until that is heard', async () => {
			const before = split();
			const account = reach(await moved(before));
			account.net.photoStorage = true;
			let armed = false;
			let change = async () => {};
			once(account, (method, path) => armed && puts('h1')(method, path), async (real) => {
				pass();
				const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...h } = account.hike('h1')!;
				account.putHike(me.id, 'h1', { ...h, visibility: 'FRIENDS', updatedAt: iso(Date.now())! } as HikeWrite);
				await change();
				return real();
			});
			const [a, b] = [await phone(account, before), await phone(account, before)];
			change = () => b.updateHike('h1', { title: 'Mine' });
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[20]);
			await b.updateHike('rec', { description: 'Home by the back gate' });
			armed = true;
			await b.run();
			expect(shownToFriends(account)).toEqual([]);
			await b.sync();
			expect(shownToFriends(account)).toEqual([]);
			expect(account.photos.get(id)).toMatchObject({ deleted: false });
			expect([...account.hikes.values()].filter((r) => r.hike.description === 'Home by the back gate')).toHaveLength(1);
		});

		it('a photo does not go to a hike shared after the run had heard of the hikes', async () => {
			const before = split();
			const account = reach(await moved(before));
			account.net.photoStorage = true;
			let armed = false;
			once(account, (method, path) => armed && method === 'GET' && path === '/api/v1/photos', async (real) => {
				const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...h } = account.hike('h1')!;
				account.putHike(me.id, 'h1', { ...h, visibility: 'FRIENDS', updatedAt: iso(Date.now())! } as HikeWrite);
				return real();
			});
			const [a, b] = [await phone(account, before), await phone(account, before)];
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[20]);
			armed = true;
			await b.sync();
			expect(account.friendSees('h1')).not.toBeNull();
			expect(shownToFriends(account)).toEqual([]);
			expect(account.photos.get(id)).toMatchObject({ deleted: false });
		});

		it('a photo waits while a change of the hike waits to be sent, as the account may show it to others still', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[20]);
			// All is heard, and nothing carried, as the run failed in something.
			account.net.photosBroken = true;
			await b.run();
			account.net.photosBroken = false;
			expect(b.hike('h1')!.line!.fileId).toBe('rec');
			await a.updateHike('h1', { visibility: 'FRIENDS' });
			await a.sync();
			pass();
			await b.updateHike('h1', { title: 'Mine' });
			account.fail.add('h1');
			await b.run();
			// Not sent in this one, which fails in nothing.
			await b.run();
			expect(account.friendSees('h1')).not.toBeNull();
			expect(shownToFriends(account)).toEqual([]);
			account.fail.clear();
			vi.setSystemTime(Date.now() + 3600_000);
			await b.sync();
			expect(shownToFriends(account)).toEqual([]);
			expect(account.photos.get(id)).toMatchObject({ deleted: false });
		});

		it.each(['FRIENDS', 'PRIVATE'] as const)('the recording’s own hike deleted on purpose stays deleted on every phone, with all the account had of it: the hike %s', async (visibility) => {
			const before = named('Up the ridge', { title: '', routeId: 'r1' });
			const account = reach(await moved(before));
			once(account, puts('h1'), async (real) => {
				const res = await real();
				const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...rec } = account.hike('rec')!;
				pass();
				account.putHike(me.id, 'rec', { ...rec, description: 'Home by the back gate', notes: 'x', review: { enjoyment: 4 }, updatedAt: iso(Date.now())! } as HikeWrite);
				pass();
				return res;
			});
			const phones = [await phone(account, before), await phone(account, before), await phone(account, before)];
			const [a, b, c] = phones;
			await a.sync();
			await a.updateHike('h1', { visibility, title: '' });
			for (const p of [a, b, c, a]) { pass(); await p.sync(); }
			for (const p of phones) {
				expect(p.listed()).toEqual(['h1', 'rec']);
				expect(p.hike('rec')).toMatchObject({ description: 'Home by the back gate', line: null });
			}
			const was = structuredClone(account.hike('h1'));
			pass();
			await a.deleteHike('rec');
			for (const p of [a, b, c, a, b, c]) { pass(); await p.sync(); }
			expect([...account.hikes.values()].filter((r) => !r.hike.deleted).map((r) => r.hike.id)).toEqual(['h1']);
			expect(account.hike('h1')).toEqual(was);
			for (const p of phones) {
				expect(p.listed()).toEqual(['h1']);
				expect(p.hike('h1')).toMatchObject({ description: '', title: '' });
				expect(p.hike('rec')).not.toHaveProperty('left');
			}
		});

		it('a photo that was still to be sent is not lost with it, and brings back none of what was deleted', async () => {
			const { account, a, b } = await both({ visibility: 'PRIVATE' });
			account.net.photoStorage = true;
			await a.sync();
			pass();
			await a.updateHike('h1', { visibility: 'FRIENDS' });
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[20]);
			await b.sync();
			const own = [...account.hikes.values()].map((r) => r.hike).find((h) => !h.deleted && h.id !== 'h1')!;
			expect(own).toMatchObject({ title: 'Hike 21 Dec 2026', date: '2026-12-21', visibility: 'PRIVATE', notes: '', description: '', review: null });
			expect(account.photos.get(id)).toMatchObject({ hikeId: own.id });
		});

		it('what the account refused of it is this phone’s alone, and is kept', async () => {
			const { account, a, b } = await both();
			// Both have heard all there is, and joined nothing, as the run failed in something.
			account.net.photosBroken = true;
			await a.run();
			await b.run();
			await b.updateHike('rec', { description: 'Home by the back gate' });
			account.refuse.add('rec');
			await b.run();
			account.net.photosBroken = false;
			expect(b.hike('rec')).toMatchObject({ pending: false, syncError: expect.any(String) });
			account.refuse.clear();
			await a.sync();
			pass();
			await b.sync();
			expect(account.hike('h1')!.description).toBe('Home by the back gate');
		});

		it('closed while it is given a hike of its own, the next start gives it no second one', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			await b.addPhoto('rec', all[20]);
			await b.updateHike('rec', { description: 'Home by the back gate' });
			await a.sync();
			pass();
			await a.updateHike('h1', { visibility: 'FRIENDS' });
			await a.sync();
			pass();
			// As where the app is closed after the hike is written and before its photo is.
			const { put } = IDBObjectStore.prototype;
			const full = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...of) {
				if (this.name === 'photos') throw new Error('closed');
				return put.apply(this, of);
			});
			await b.run();
			expect(full.mock.contexts.some((s) => (s as IDBObjectStore).name === 'photos')).toBe(true);
			full.mockRestore();
			const again = await b.reopen();
			await again.sync();
			await again.sync();
			const own = [...account.hikes.values()].map((r) => r.hike).filter((h) => !h.deleted && h.id !== 'h1');
			expect(own).toHaveLength(1);
			expect(again.photosOn(own[0].id)).toHaveLength(1);
			expect(shownToFriends(account)).toEqual([]);
		});

		it('a note and a photo on a recording’s hike that was deleted for good go with it', async () => {
			const { account, a, b } = await both({ visibility: 'FRIENDS' });
			account.net.photoStorage = true;
			await a.deleteHike('rec');
			await a.sync();
			pass();
			const id = await b.addPhoto('rec', all[3]);
			await b.updateHike('rec', { notes: 'the gate was shut' });
			await b.sync();
			expect([b.hike('rec')!.deleted, b.hike('rec')!.left, b.photo(id)]).toEqual([true, undefined, undefined]);
			expect(account.hike('h1')).toMatchObject({ notes: '', line: null });
		});

		it('a photo that is on the account with it keeps it, and the two are left as they are', async () => {
			const { account, a, b } = await both();
			account.net.photoStorage = true;
			const id = await b.addPhoto('rec', all[3]);
			await inTurn(a, b, false);
			expect(account.photos.get(id)).toMatchObject({ hikeId: 'rec', deleted: false });
			for (const p of [a, b]) expect([p.photosOn('rec'), p.listed()]).toEqual([[id], ['h1', 'rec']]);
		});

		it('a photo that reaches the account in the middle of the join keeps it, and it is listed', async () => {
			const before = split();
			const account = reach(await moved(before));
			once(account, puts('h1'), async (real) => {
				const res = await real();
				account.photos.set('p1', { owner: me.id, id: 'p1', hikeId: 'rec', visitId: null, description: '', takenAt: null, pin: null, width: 4, height: 3, updatedAt: iso(Date.now())!, deleted: false, revision: 1 } as never);
				return res;
			});
			const a = await phone(account, before);
			await a.run();
			await a.run();
			expect(account.photos.get('p1')!.deleted).toBe(false);
			expect(account.hike('rec')!.deleted).toBe(false);
			expect(a.listed()).toEqual(['h1', 'rec']);
			expect(a.photosOn('rec')).toEqual(['p1']);
		});

		describe('while the deletion that ends its join waits to be sent', () => {
			const TEXT = 'Home by the back gate';
			/** One phone has joined the two and the account has the line on the hike; its deletion of the recording's own hike did not get through. */
			const goneWaits = async (before: Required<Before> = split()) => {
				const account = reach(await moved(before));
				account.net.photoStorage = true;
				once(account, puts('rec'), noSignal);
				const [a, b] = [await phone(account, before), await phone(account, before)];
				await a.run();
				expect([a.hike('rec')!.deleted, account.hike('rec')!.deleted, account.hike('h1')!.line!.fileId]).toEqual([true, false, 'rec']);
				pass();
				return { account, a, b };
			};
			/** Shared on a phone that knows of its line. */
			const sharedNow = (account: FakeAccount) => {
				const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...h } = account.hike('h1')!;
				account.putHike(me.id, 'h1', { ...h, visibility: 'FRIENDS', shareConfirmed: true, updatedAt: iso(Date.now())! } as HikeWrite);
				pass();
			};
			const WRITTEN = ['description', 'review', 'note', 'photo'] as const;
			/** Written on the other phone, which the account takes; the photo's id where it is one. */
			const write = async (b: Phone, what: (typeof WRITTEN)[number], id = 'rec'): Promise<string | undefined> => {
				let photo: string | undefined;
				if (what === 'description') await b.updateHike(id, { description: TEXT });
				else if (what === 'review') await b.review(id, { enjoyment: 4, note: TEXT });
				else if (what === 'note') await b.updateHike(id, { notes: TEXT });
				else photo = await b.addPhoto(id, all[3]);
				await b.sync();
				pass();
				return photo;
			};
			const has = (what: (typeof WRITTEN)[number]) =>
				what === 'description' ? { description: TEXT } : what === 'review' ? { review: { enjoyment: 4, note: TEXT } } : what === 'note' ? { notes: TEXT } : {};
			const HEARD = [['before it heard of the join', false], ['after it had heard of the join', true]] as const;
			const live = (account: FakeAccount) => [...account.hikes.values()].filter((r) => !r.hike.deleted).map((r) => r.hike.id).sort();
			const settle = async (a: Phone, b: Phone) => { for (const p of [a, b, a, b]) { await p.sync(); pass(); } };

			it.each(HEARD.flatMap((h) => WRITTEN.filter((w) => w !== 'photo').map((w) => [w, ...h] as const)))('a %s written on another phone %s is on the hike, once, and nowhere else', async (what, _, heard) => {
				const { account, a, b } = await goneWaits();
				if (heard) await b.sync();
				await write(b, what);
				expect(account.hike('rec')).toMatchObject(has(what));
				await a.sync();
				expect(account.hike('h1')).toMatchObject(has(what));
				expect(puttings(account).at(-1)).toBe('rec gone');
				expect(a.hike('rec')).toMatchObject({ deleted: true, pending: false });
				await settle(a, b);
				areOne(account, [a, b], '06:00', '08:00');
				expect(account.hike('h1')).toMatchObject(has(what));
				for (const p of [a, b]) {
					expect(p.hike('h1')).toMatchObject(has(what));
					expect(p.listed()).toEqual(['h1']);
					expect(p.hike('rec')).not.toHaveProperty('left');
				}
			});

			it.each(HEARD)('a photo put on it on another phone %s keeps it, and its file: the hike of its own is listed on both', async (_, heard) => {
				const { account, a, b } = await goneWaits();
				if (heard) await b.sync();
				const id = (await write(b, 'photo'))!;
				expect(account.photos.get(id)).toMatchObject({ hikeId: 'rec', deleted: false });
				await a.sync();
				await settle(a, b);
				expect(account.photos.get(id)).toMatchObject({ hikeId: 'rec', deleted: false });
				expect(account.hike('rec')).toMatchObject({ deleted: false, line: null, visibility: 'PRIVATE' });
				expect(account.hike('h1')).toMatchObject({ line: { fileId: 'rec' } });
				for (const p of [a, b]) {
					expect([p.photosOn('rec'), p.photosOn('h1'), p.listed()]).toEqual([[id], [], ['h1', 'rec']]);
					expect(p.library().hikes).toEqual(['h1: rec 22', 'rec: none']);
				}
				// A hike that had a line this phone knew of.
				expect(a.hike('rec')).toMatchObject({ lineKnown: true, pending: false });
				expect(a.hike('rec')).not.toHaveProperty('goneByJoin');
				safe(account, [a, b]);
			});

			it.each(HEARD.flatMap((h) => WRITTEN.filter((w) => w !== 'note').map((w) => [w, ...h] as const)))('a %s, written on another phone %s, stays the hiker’s alone where the hike is with friends by now', async (what, _, heard) => {
				const { account, a, b } = await goneWaits();
				if (heard) await b.sync();
				sharedNow(account);
				const id = await write(b, what);
				for (const p of [a, b, a, b]) {
					await p.sync();
					pass();
					expect(shownToFriends(account)).toEqual([]);
				}
				expect(account.friendSees('h1')).not.toBeNull();
				expect(live(account)).toEqual(['h1', 'rec']);
				expect(account.hike('rec')).toMatchObject({ ...has(what), line: null, visibility: 'PRIVATE' });
				expect(account.hike('h1')).toMatchObject({ description: '', review: null, line: { fileId: 'rec' } });
				if (id) expect(account.photos.get(id)).toMatchObject({ hikeId: 'rec', deleted: false });
				for (const p of [a, b]) {
					expect(p.listed()).toEqual(['h1', 'rec']);
					expect(p.hike('rec')).toMatchObject({ ...has(what), deleted: false, line: null, pending: false });
					expect(p.hike('h1')!.description).toBe('');
					expect(p.hike('h1')).not.toHaveProperty('review');
					if (id) expect(p.photosOn('rec')).toEqual([id]);
				}
				safe(account, [a, b]);
			});

			it.each(HEARD)('a note written on another phone %s goes to the hike though it is with friends, as a note never is', async (_, heard) => {
				const { account, a, b } = await goneWaits();
				if (heard) await b.sync();
				sharedNow(account);
				await write(b, 'note');
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual(['h1']);
				expect(account.hike('h1')).toMatchObject({ notes: TEXT, visibility: 'FRIENDS', line: { fileId: 'rec' } });
				for (const p of [a, b]) expect([p.listed(), p.hike('h1')!.notes]).toEqual([['h1'], TEXT]);
			});

			it('a title typed there goes to a hike that has none', async () => {
				const { account, a, b } = await goneWaits(split({ title: '', routeId: 'r1' }));
				await b.sync();
				await b.updateHike('rec', { title: 'Up the ridge' });
				await b.sync();
				pass();
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual(['h1']);
				for (const h of [account.hike('h1'), a.hike('h1'), b.hike('h1')]) expect(h).toMatchObject({ title: 'Up the ridge', line: { fileId: 'rec' } });
			});

			it('a note it had when the two were joined is not put on the hike a second time', async () => {
				const before = split({ notes: 'windy' });
				const account = reach(await moved(before));
				once(account, puts('h1'), async (real) => {
					const res = await real();
					const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...rec } = account.hike('rec')!;
					pass();
					account.putHike(me.id, 'rec', { ...rec, notes: 'the gate was shut', updatedAt: iso(Date.now())! } as HikeWrite);
					pass();
					return res;
				});
				once(account, puts('rec'), noSignal);
				const a = await phone(account, before);
				await a.run();
				expect([a.hike('rec')!.deleted, account.hike('rec')!.deleted, account.hike('h1')!.notes]).toEqual([true, false, 'windy\n\nthe gate was shut']);
				// The hiker takes it off the hike: it is not news when the deletion goes.
				pass();
				await a.updateHike('h1', { notes: 'windy' });
				await a.sync();
				await a.sync();
				expect(live(account)).toEqual(['h1']);
				expect(account.hike('h1')!.notes).toBe('windy');
			});

			it('a review where the hike has one of its own by now stays in a hike of its own', async () => {
				const { account, a, b } = await goneWaits();
				await b.sync();
				await b.review('h1', { enjoyment: 2 });
				await write(b, 'review');
				// In the one run, though the hike was changed on the other phone since this one heard of it.
				await a.sync();
				expect(a.listed()).toEqual(['h1', 'rec']);
				await settle(a, b);
				expect(live(account)).toEqual(['h1', 'rec']);
				expect(account.hike('h1')).toMatchObject({ review: { enjoyment: 2 } });
				expect(account.hike('rec')).toMatchObject(has('review'));
				for (const p of [a, b]) expect(p.listed()).toEqual(['h1', 'rec']);
			});

			it('where the hike waits to be sent itself, the deletion waits for it', async () => {
				const { account, a, b } = await goneWaits();
				await write(b, 'description');
				await a.updateHike('h1', { notes: 'windy' });
				account.fail.add('h1');
				await a.run();
				expect(account.hike('rec')).toMatchObject({ deleted: false, description: TEXT });
				// Nor is anything put on a hike of which the account has yet to say what it is.
				expect(a.hike('h1')).toMatchObject({ description: '', pending: true });
				account.fail.clear();
				vi.setSystemTime(Date.now() + 3600_000);
				await a.sync();
				await settle(a, b);
				areOne(account, [a, b], '06:00', '08:00');
				expect(account.hike('h1')).toMatchObject({ notes: 'windy', description: TEXT });
			});

			it.each(['note', 'description'] as const)('a %s that would make the hike’s own longer than the account takes stays in a hike of its own', async (what) => {
				const long = (letter: string, n: number) => letter.repeat(n);
				const { account, a, b } = await goneWaits(split({ notes: long('w', 100), description: long('d', 100) }));
				await b.sync();
				await b.updateHike('rec', what === 'note' ? { notes: long('n', 4950) } : { description: long('e', 4950) });
				await b.sync();
				pass();
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual(['h1', 'rec']);
				expect(account.hike('h1')).toMatchObject({ notes: long('w', 100), description: long('d', 100) });
				expect([account.hike('rec')!.notes.length, account.hike('rec')!.description.length]).toEqual(what === 'note' ? [4950, 0] : [0, 4950]);
				for (const p of [a, b]) expect([p.listed(), p.hike('h1')!.syncError]).toEqual([['h1', 'rec'], undefined]);
			});

			it('where no hike has the recording by now, it stays with what was written in it', async () => {
				const { account, a, b } = await goneWaits();
				await b.sync();
				await b.deleteHike('h1');
				await write(b, 'description');
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual(['rec']);
				expect(account.hike('rec')).toMatchObject({ description: TEXT, line: null });
				for (const p of [a, b]) expect([p.listed(), p.hike('rec')!.description]).toEqual([['rec'], TEXT]);
			});

			it('where no hike has the recording by now and nothing was written in it, it goes', async () => {
				const { account, a, b } = await goneWaits();
				await b.sync();
				await b.deleteHike('h1');
				await b.sync();
				pass();
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual([]);
				for (const p of [a, b]) expect(p.listed()).toEqual([]);
				// The recording went with the hike that had it, deleted on purpose; this deletion took nothing.
				expect(account.objects.has(account.key(me.id, 'rec'))).toBe(false);
			});

			it('it has the recording again by now, as the hike that had it was deleted and a file of the hiker’s read in: it is not deleted, and the recording stays', async () => {
				const { account, a, b } = await goneWaits();
				const file = await b.exportFile();
				await b.sync();
				await b.deleteHike('h1');
				await b.sync();
				pass();
				expect(account.objects.has(account.key(me.id, 'rec'))).toBe(false);
				await b.importFile(file);
				await b.sync();
				pass();
				expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual(['rec']);
				expect(account.hike('rec')).toMatchObject({ line: { fileId: 'rec' } });
				for (const p of [a, b]) expect(p.library().hikes).toEqual(['rec: rec 22']);
				safe(account, [a, b]);
				expect(a.hike('rec')).not.toHaveProperty('goneByJoin');
			});

			it('it is given the recording again between the asking and the deletion: the account keeps it and its recording, and the phone has it back with nothing said', async () => {
				const before = split();
				const account = reach(await moved(before));
				const real = account.fetch;
				let how: 'cut' | 'window' | 'open' = 'cut';
				account.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
					const req = input instanceof Request ? input : new Request(input, init);
					if (req.method === 'PUT' && req.url.endsWith('/api/v2/hikes/rec')) {
						if (how === 'cut') throw new TypeError('Failed to fetch');
						if (how === 'window') {
							how = 'open';
							// On another phone, after this one asked: the hike that had the recording is deleted, and a file of the hiker's gives it back to its own.
							const { revision: _r, mapPictureCurrent: _m, part: _p, line, ...h1 } = account.hike('h1')!;
							const file = account.objects.get(account.key(me.id, 'rec'))!;
							account.putHike(me.id, 'h1', { ...h1, deleted: true, updatedAt: iso(Date.now())! } as HikeWrite);
							account.putFile(me.id, 'rec', file);
							const { revision: _v, mapPictureCurrent: _c, part: _q, line: _l, ...rec } = account.hike('rec')!;
							const { fileBytes: _b, ...given } = line!;
							account.putHike(me.id, 'rec', { ...rec, startedAt: h1.startedAt, finishedAt: h1.finishedAt, line: given, updatedAt: iso(Date.now())! } as HikeWrite);
							expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
						}
					}
					return real(req);
				}) as typeof fetch;
				const a = await phone(account, before);
				await a.run();
				expect([a.hike('rec')!.deleted, account.hike('rec')!.deleted, account.hike('h1')!.line!.fileId]).toEqual([true, false, 'rec']);
				pass();
				how = 'window';
				await a.run();
				expect(how).toBe('open');
				// It knew of no line when it was asked to go, and says so: the account does not take a recording with it.
				expect(account.hikePuts.at(-1)).toMatchObject({ id: 'rec', body: { deleted: true, knowsNoLine: true } });
				expect(account.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
				expect(account.objects.has(account.key(me.id, 'rec'))).toBe(true);
				// Nobody asked to delete it: it is back as the account has it, and nothing is said.
				expect(a.hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec' } });
				expect(a.hike('rec')).not.toHaveProperty('notTaken');
				expect(a.hike('rec')).not.toHaveProperty('goneByJoin');
				expect(a.words('rec')).toBeUndefined();
				pass();
				await a.run();
				pass();
				await a.sync();
				expect(a.listed()).toEqual(['rec']);
				expect(a.words('rec')).toBeUndefined();
				expect(a.library().hikes).toEqual(['rec: rec 22']);
				safe(account, [a]);
			});

			it('what was carried to the hike is not carried again where the deletion fails once more and the hiker changes the hike', async () => {
				const before = split();
				const account = reach(await moved(before));
				const real = account.fetch;
				let cut = true;
				account.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
					const req = input instanceof Request ? input : new Request(input, init);
					if (cut && req.method === 'PUT' && req.url.endsWith('/api/v2/hikes/rec')) throw new TypeError('Failed to fetch');
					return real(req);
				}) as typeof fetch;
				const [a, b] = [await phone(account, before), await phone(account, before)];
				await a.run();
				pass();
				cut = false;
				await b.sync();
				await b.updateHike('rec', { description: TEXT, notes: 'the gate was shut' });
				await b.review('rec', { enjoyment: 4 });
				await b.sync();
				pass();
				cut = true;
				await a.run();
				expect(account.hike('h1')).toMatchObject({ description: TEXT, notes: 'the gate was shut', review: { enjoyment: 4 } });
				expect([a.hike('rec')!.deleted, account.hike('rec')!.deleted]).toEqual([true, false]);
				pass();
				await a.updateHike('h1', { description: '', notes: 'open again' });
				await a.review('h1', null);
				cut = false;
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual(['h1']);
				expect(account.hike('h1')).toMatchObject({ description: '', notes: 'open again', review: null });
				for (const p of [a, b]) expect([p.hike('h1')!.description, p.hike('h1')!.notes, p.hike('h1')!.review]).toEqual(['', 'open again', undefined]);
			});

			it.each(['renamed', 'shared'])('the hike %s on another phone just as the account is asked: nothing is written over, nor shown, and nothing lost', async (how) => {
				const before = split();
				const account = reach(await moved(before));
				let [armed, gets] = [false, 0];
				// The second time it is asked: for all its hikes, just before the deletion.
				once(account, (method, path) => armed && method === 'GET' && path === '/api/v2/hikes' && ++gets === 2, async (real) => {
					if (how === 'shared') sharedNow(account);
					else {
						const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...h } = account.hike('h1')!;
						account.putHike(me.id, 'h1', { ...h, title: 'Renamed', updatedAt: iso(Date.now())! } as HikeWrite);
						pass();
					}
					return real();
				});
				once(account, puts('rec'), noSignal);
				const [a, b] = [await phone(account, before), await phone(account, before)];
				await a.run();
				pass();
				await write(b, 'description');
				armed = true;
				await a.sync();
				expect(gets).toBeGreaterThan(1);
				expect(shownToFriends(account)).toEqual([]);
				for (const p of [a, b, a, b]) {
					await p.sync();
					pass();
					expect(shownToFriends(account)).toEqual([]);
				}
				if (how === 'shared') {
					expect(live(account)).toEqual(['h1', 'rec']);
					expect([account.hike('h1')!.description, account.hike('rec')!.description]).toEqual(['', TEXT]);
				} else {
					expect(live(account)).toEqual(['h1']);
					expect(account.hike('h1')).toMatchObject({ title: 'Renamed', description: TEXT });
				}
			});

			it.each(['its hikes', 'its photos'])('the account cannot be asked for %s: the deletion waits, and is not sent unread', async (which) => {
				const { account, a, b } = await goneWaits();
				await write(b, 'description');
				if (which === 'its hikes') account.net.hikePullBroken = true;
				else account.net.photosBroken = true;
				await a.run();
				expect(account.hike('rec')).toMatchObject({ deleted: false, description: TEXT });
				expect(puttings(account)).not.toContain('rec gone');
				expect(a.hike('rec')).toMatchObject({ deleted: true, pending: true });
				account.net.hikePullBroken = account.net.photosBroken = false;
				vi.setSystemTime(Date.now() + 3600_000);
				await a.sync();
				await settle(a, b);
				areOne(account, [a, b], '06:00', '08:00');
				expect(account.hike('h1')!.description).toBe(TEXT);
			});

			it('with nothing written there meanwhile it is deleted, and the account is asked first', async () => {
				const { account, a, b } = await goneWaits();
				account.log.length = 0;
				const gets = account.hikeGets.length;
				await a.sync();
				const sent = account.log.indexOf('hike:rec');
				expect(account.log.slice(0, sent)).toContain('photos:get');
				expect(account.log[sent - 1]).toBe('hikes:get');
				// All of them, and not only those changed since last time: two before it, and the run's own after.
				expect(account.hikeGets.slice(gets).map((g) => g.since === 0)).toEqual([false, true, false]);
				await settle(a, b);
				areOne(account, [a, b], '06:00', '08:00');
			});

			it('deleted on purpose, it is sent as it is and unread, and what was written there meanwhile goes with it', async () => {
				const before = split();
				const account = reach(await moved(before));
				// Left in place with a description, which both phones have.
				once(account, puts('h1'), async (real) => {
					const res = await real();
					const { revision: _r, mapPictureCurrent: _m, part: _p, line: _l, ...rec } = account.hike('rec')!;
					pass();
					account.putHike(me.id, 'rec', { ...rec, description: TEXT, updatedAt: iso(Date.now())! } as HikeWrite);
					pass();
					return res;
				});
				once(account, puts('rec'), noSignal);
				const [a, b] = [await phone(account, before), await phone(account, before)];
				for (const p of [a, b, a]) { await p.sync(); pass(); }
				for (const p of [a, b]) expect(p.listed()).toEqual(['h1', 'rec']);
				const was = structuredClone(account.hike('h1'));
				await a.deleteHike('rec');
				await a.run();
				expect(account.hike('rec')!.deleted).toBe(false);
				pass();
				await b.updateHike('rec', { notes: 'the gate was shut' });
				await b.review('rec', { enjoyment: 4 });
				await b.sync();
				pass();
				account.log.length = 0;
				await a.sync();
				expect(account.log.slice(0, account.log.indexOf('hike:rec'))).not.toContain('hikes:get');
				await settle(a, b);
				expect(live(account)).toEqual(['h1']);
				expect(account.hike('h1')).toEqual(was);
				for (const p of [a, b]) {
					expect(p.listed()).toEqual(['h1']);
					expect(p.hike('h1')).toMatchObject({ description: '', notes: '' });
					expect(p.hike('rec')).not.toHaveProperty('left');
				}
			});

			it('the deletions of two joins wait at once: what was written in each is on its own hike', async () => {
				const DAY = 24 * 3600_000;
				const next = all.map((p): TrackPt => [p[0], p[1], p[2], p[3]! + DAY]);
				const one = split();
				const before: Required<Before> = {
					hikes: [...one.hikes, hikeOf({ id: 'h2', title: 'Next day', date: '2026-12-22', startedAt: iso(at('06:00') + DAY), finishedAt: iso(at('08:00') + DAY), owner: me.id, shareConfirmed: true })],
					tracks: [...one.tracks, trackOf({ id: 'rec2', ...mine, name: 'Track 22 Dec 2026', segments: [next], startedAt: at('06:00') + DAY, endedAt: at('09:30') + DAY, bbox: [18.4, -33.95, 18.401, -33.9], addedAt: at('09:30') + DAY, updatedAt: iso(at('09:30') + DAY)! })]
				};
				const account = reach(await moved(before));
				const real = account.fetch;
				let cut = true;
				account.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
					const req = input instanceof Request ? input : new Request(input, init);
					if (cut && req.method === 'PUT' && /\/api\/v2\/hikes\/rec2?$/.test(req.url)) throw new TypeError('Failed to fetch');
					return real(req);
				}) as typeof fetch;
				const [a, b] = [await phone(account, before), await phone(account, before)];
				await a.run();
				await a.run();
				expect([a.hike('rec')!.deleted, a.hike('rec2')!.deleted, account.hike('rec')!.deleted, account.hike('rec2')!.deleted]).toEqual([true, true, false, false]);
				cut = false;
				pass();
				await b.sync();
				await b.updateHike('rec', { description: TEXT });
				await b.updateHike('rec2', { notes: 'the gate was shut' });
				await b.sync();
				pass();
				await a.sync();
				await settle(a, b);
				expect(live(account)).toEqual(['h1', 'h2']);
				expect(account.hike('h1')).toMatchObject({ description: TEXT, notes: '', line: { fileId: 'rec' } });
				expect(account.hike('h2')).toMatchObject({ description: '', notes: 'the gate was shut', line: { fileId: 'rec2' } });
				for (const p of [a, b]) {
					expect(p.listed()).toEqual(['h1', 'h2']);
					expect([p.hike('h1')!.description, p.hike('h2')!.notes]).toEqual([TEXT, 'the gate was shut']);
				}
			});
		});
	});
});
