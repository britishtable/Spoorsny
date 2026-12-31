import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { get } from 'svelte/store';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { moveOf, type OldHike } from '$lib/library/move';
import { encodeTrackFile } from '$lib/tracks/file';
import type { SavedTrack } from '$lib/tracks/store';
import { BASE, fakeAccount, type FakeAccount, type HikeWrite } from './fake-account';

// Kept across resetModules, as in tracks/store.test.ts.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());

const me = { id: 'user-a', displayName: 'Anele', initials: 'A', role: 'USER' as const };
const signedIn = { accessToken: 'tok-a', accessExpiresAt: '2099-01-01T00:00:00.000Z', refreshToken: 'r', user: me };

/** What was on a phone before the move, and on the account: hikes and tracks kept apart. */
interface Before { hikes?: OldHike[]; tracks?: SavedTrack[] }
const mine = { owner: me.id, uploaded: true } as const;

/** The app on one phone, signed in, that makes the move of what it had `before` as it starts, before it has synced anything. */
async function phone(account: FakeAccount, before: Before = {}) {
	const disk = new IDBFactory();
	globalThis.indexedDB = disk;
	vi.resetModules();
	const db = await import('$lib/journal/db');
	await db.getOldHikes();
	const journalDb = await openDB('kaapspoor');
	for (const h of before.hikes ?? []) await journalDb.put('hikes', h);
	journalDb.close();
	const tracksDb = await openDB('spoorsny-tracks', 2, { upgrade(d) { d.createObjectStore('tracks', { keyPath: 'id' }); } });
	for (const t of before.tracks ?? []) await tracksDb.put('tracks', t);
	tracksDb.close();

	await import('$lib/library/move-stores');
	const journal = await import('$lib/journal/store');
	const routes = await import('$lib/library/routes');
	const points = await import('$lib/library/points');
	const tracks = await import('$lib/tracks/store');
	const { newLine } = await import('$lib/tracks/measure');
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
		sync: on(async () => {
			await syncNow();
			expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0, errorCount: 0, routePendingCount: 0, routeErrorCount: 0 });
		}),
		/** A run that may leave something waiting. */
		run: on(syncNow),
		updateHike: on(journal.updateHike), deleteHike: on(journal.deleteHike), removeLine: on(journal.removeLine), walkedRoute: on(routes.walkedRoute),
		renameRoute: on(routes.renameRoute), deleteRoute: on(routes.deleteRoute),
		addRoute: on(async (name: string) => (await routes.addRoutes([{ ...trackOf(), name }]))[0].id),
		record: on(async (title: string) => {
			const id = crypto.randomUUID();
			return journal.logHike({ id, routeId: null, date: '2026-12-01', notes: '', title }, newLine(id, trackOf(), 'recorded'));
		}),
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
async function moved({ hikes = [], tracks = [] }: Before): Promise<FakeAccount> {
	const account = fakeAccount();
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
