import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { configureSession, signIn } from '$lib/account/session';
import type { Hike } from '$lib/data/types';
import { trimmed } from '$lib/hike/fixtures/twelve';
import { syntheticWalk } from '$lib/hike/fixtures/synthetic-walk';
import type { MeasuredSummary } from '$lib/hike/summary';
import { makeSummary, trackOf } from '$lib/hike/summary-view';
import { getMeta, resetDbForTests, setMeta } from '$lib/journal/db';
import { applyServerHike, hikes, logHike, replaceAll, setClockForTests, updateHike } from '$lib/journal/store';
import { measuredSummary, withSummary } from '$lib/library/figures';
import { applyRoute, ownRouteRecords } from '$lib/library/routes';
import { clearLibrary } from '$lib/library/seed-fixtures';
import type { DemTile } from '$lib/tracks/heights';
import { newLine } from '$lib/tracks/measure';
import { cutTo } from '$lib/tracks/part';
import * as tracks from '$lib/tracks/store';
import { BASE, fakeAccount, memoryStorage, type FakeAccount } from './fake-account';
import { repairFigures } from './figures';
import { syncNow, syncState } from './sync';

const map = vi.hoisted(() => ({ edition: 1 as number | undefined, published: true, read: async (): Promise<DemTile | null> => null }));
vi.mock('$lib/tracks/terrain-reader', () => ({ terrainReader: () => Object.assign(() => map.read(), { edition: map.edition, published: map.published }) }));

let server: FakeAccount;
const hike = (id = 'h1') => get(hikes).get(id)!;
const line = (id = 'h1') => get(tracks.trackRecords).find((t) => t.id === id)!;
const near = (got: number, want: number) => expect(Math.abs(got - want) / want).toBeLessThan(0.03);
/** Terrain of one height everywhere. */
const flat = (m: number) => {
	const v = (m + 10000) * 10;
	return async (): Promise<DemTile> => ({ size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) });
};

beforeEach(async () => {
	Object.assign(map, { edition: 1, published: true, read: async () => null });
	let tick = 0;
	setClockForTests(() => new Date(Date.parse('2026-12-21T12:00:00.000Z') + 1000 * tick++).toISOString());
	await resetDbForTests();
	await new Promise<void>((resolve, reject) => {
		const req = indexedDB.deleteDatabase('kaapspoor');
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
	await tracks.resetTracksForTests();
	await clearLibrary();
	server = fakeAccount();
	vi.stubGlobal('fetch', server.fetch);
	configureSession({ storage: memoryStorage(), fetch: server.fetch, baseUrl: BASE });
	await signIn('a@example.com', 'a-long-password');
});
afterEach(() => {
	setClockForTests(null);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

// A fix every five seconds: enough to measure, and quick to store.
const whole = syntheticWalk();
const thin = <T,>(all: T[][]) => all.map((s) => s.filter((_, i) => i % 5 === 0 || i === s.length - 1));
const walk = { ...whole, segments: thin(whole.segments), ground: thin(whole.ground) };

/** A hike and its line, waiting to go up, with the figures an older build gave them; `mapped`: with the map's heights beside its own. */
async function oldHike(over: Partial<tracks.WholeLine> = {}, mapped = true): Promise<{ made: Hike; right: MeasuredSummary }> {
	const made = await logHike({ id: 'h1', routeId: null, title: 'Walk', date: '2026-12-21', notes: '' }, newLine('h1', { name: 'Walk', segments: walk.segments, marks: [] }, over.source ?? 'recorded'));
	await tracks.applyLine('h1', (c) => ({
		...c, ...(mapped ? { mapHeights: walk.ground, heightsFrom: 'map' as const, terrain: 1 } : {}), ...over
	}));
	const right = await makeSummary(hike(), trackOf(hike(), get(tracks.trackRecords))!);
	const { actual: { elapsedS }, ...rest } = right;
	await applyServerHike({
		...hike(), distanceM: 6305, ascentM: 19452, movingS: 4030, measuredOn: undefined, summary: { ...rest, pace: 0.07, actual: { elapsedS, stoppedS: 0 } }
	});
	return { made, right };
}
const sent = () => server.hikePuts.length;
const files = () => server.log.filter((l) => l.startsWith('r2put')).length;

describe('figures an older build measured', () => {
	it("one repair for a hike's figures, sent once for a copy", async () => {
		const { made, right } = await oldHike();
		await syncNow();
		// The hike as it was, and then once with its figures put right: line, summary and all.
		expect(sent()).toBe(2);
		const h = hike();
		near(h.distanceM!, walk.truth.distanceM);
		near(h.ascentM!, walk.truth.ascentM);
		near(h.movingS!, walk.truth.movingS);
		expect(h).toMatchObject({ pending: false, updatedAt: made.updatedAt, title: 'Walk', measuredOn: 103 });
		expect(measuredSummary(h)).toMatchObject({ pace: right.pace, actual: { stoppedS: right.actual.stoppedS } });
		expect(server.hike('h1')).toMatchObject({ distanceM: h.distanceM, ascentM: h.ascentM, movingS: h.movingS, figuresMark: 103, summary: { pace: right.pace } });
		expect(files()).toBe(1);
		await syncNow();
		await syncNow();
		expect(sent()).toBe(2);

		// An account that will not have them: not sent again while it still has that copy, after a restart either.
		const row = server.hikes.get('h1')!;
		row.hike = { ...row.hike, distanceM: 6305, ascentM: 19452, movingS: 4030, figuresMark: null, revision: 50 };
		const stubborn = { ...row.hike };
		server.net.figuresStay = true;
		await syncNow();
		expect(sent()).toBe(3);
		expect(server.hike('h1')).toMatchObject({ distanceM: 6305, figuresMark: null });
		for (let i = 1; i <= 3; i++) {
			row.hike = { ...stubborn, revision: 60 + i };
			server.hikes.set('h1', row);
			await tracks.resetTracksForTests();
			await syncNow();
		}
		expect(sent()).toBe(3);
		expect(hike()).toMatchObject({ measuredOn: 103, distanceM: h.distanceM, pending: false });
		// Another copy: worth another try.
		row.hike = { ...stubborn, updatedAt: '2026-12-22T09:00:00Z', revision: 70 };
		server.hikes.set('h1', row);
		await syncNow();
		expect(sent()).toBe(4);
	});

	it("figures put right are the part's", async () => {
		await oldHike();
		const all = walk.segments.flat();
		const part = { from: null, to: all[Math.floor(all.length / 2)][3], movedAt: 1 };
		await applyServerHike({ ...trimmed(hike(), part, walk.segments), owner: 'user-a', pending: false });
		expect(await repairFigures('user-a')).toBe(true);
		const want = tracks.measure(cutTo({ segments: walk.segments, mapHeights: walk.ground }, part));
		expect(want.distanceM).toBeLessThan(0.8 * walk.truth.distanceM);
		expect(hike()).toMatchObject({
			distanceM: want.distanceM, ascentM: want.ascentM, movingS: want.movingS, measuredOn: 103, pending: true, line: { endedAt: part.to, bbox: want.bbox }
		});
		expect(tracks.wholeLine('h1')!.segments).toEqual(walk.segments);
	});

	it('are left alone when they are right, and the hike is not sent only to say so', async () => {
		const { right } = await oldHike();
		await applyServerHike({ ...withSummary(hike(), right), distanceM: right.actual.distanceM! + 0.4, measuredOn: undefined });
		await syncNow();
		expect(sent()).toBe(1);
		expect(hike().measuredOn).toBe(103);
		// Nor when the account sends that copy again.
		await setMeta('syncCursor:user-a', 0);
		await syncNow();
		await syncNow();
		expect(sent()).toBe(1);
	});

	it('of a line with heights of its own are put right too', async () => {
		const { right } = await oldHike({ source: 'imported' }, false);
		await syncNow();
		expect(sent()).toBe(2);
		expect(server.hike('h1')).toMatchObject({ distanceM: expect.closeTo(right.actual.distanceM!, -1), figuresMark: 3 });
		expect(hike()).toMatchObject({ measuredOn: 3, pending: false });
		// Another device does not take its heights for the map's.
		await replaceAll({ hikes: [], routeNotes: [] });
		await setMeta('syncCursor:user-a', 0);
		await syncNow();
		expect(hike()).toMatchObject({ measuredOn: 3, line: { source: 'imported' } });
		expect(hike().line!.heightsFrom).toBeUndefined();
		expect(sent()).toBe(2);
	});

	it("of a route to follow are put right with one repair, that goes in the same run", async () => {
		await tracks.loadTracks();
		// The account has it as this phone does, and does not send it again.
		server.putFile('user-a', 'r1', new Blob(['x']));
		server.putRoute('user-a', 'r1', { name: 'Plan', source: 'IMPORTED', addedAt: '2026-12-01T09:00:00.000Z', distanceM: 6305, ascentM: 19452, updatedAt: '2026-12-01T09:00:00.000Z', deleted: false });
		await setMeta('routeCursor:user-a', 1);
		await applyRoute('r1', () => ({
			id: 'r1', name: 'Plan', source: 'imported', addedAt: 1, distanceM: 6305, ascentM: 19452, bbox: tracks.measure(walk).bbox, heightsFrom: 'map', terrain: 1, visible: true,
			updatedAt: '2026-12-01T09:00:00.000Z', deleted: false, owner: 'user-a', pending: false, uploaded: true
		}), { id: 'r1', segments: walk.segments.map((s, i) => s.map((p, k): typeof p => [p[0], p[1], walk.ground[i][k], p[3]])), marks: [] });
		await syncNow();
		const r = get(ownRouteRecords)[0];
		near(r.distanceM, walk.truth.distanceM);
		expect(r).toMatchObject({ measuredOn: 103, pending: false, updatedAt: '2026-12-01T09:00:00.000Z' });
		expect(server.route('r1')).toMatchObject({ distanceM: r.distanceM, ascentM: r.ascentM, terrain: 103 });
		await syncNow();
		expect([sent(), server.routePuts.length]).toEqual([0, 1]);
	});

	it('never undo what another phone changed', async () => {
		await oldHike();
		await syncNow();
		const { revision: _r, id: _i, mapPictureCurrent: _m, ...copy } = server.hike('h1')!;
		server.putHike('user-a', 'h1', { ...copy, title: 'Theirs', hideEnds: true, updatedAt: '2026-12-22T09:00:00.000Z' } as never);
		await applyServerHike({ ...hike(), distanceM: 6305, measuredOn: undefined });
		await syncNow();
		expect(server.hike('h1')).toMatchObject({ title: 'Theirs', hideEnds: true, updatedAt: '2026-12-22T09:00:00Z' });
		expect(hike()).toMatchObject({ title: 'Theirs', hideEnds: true });
		expect(hike().distanceM).toBeGreaterThan(8000);
	});

	it("wait for the map's heights: the phone's own are no better than what is kept", async () => {
		await oldHike({}, false);
		await syncNow();
		expect(sent()).toBe(1);
		expect(hike().distanceM).toBe(6305);
	});

	it('are not put right without the account having been read first', async () => {
		await oldHike();
		server.net.down = true;
		await syncNow();
		expect(hike().distanceM).toBe(6305);
	});

	it('are not put right after a run in which something failed', async () => {
		await oldHike();
		server.net.visitsBroken = false;
		server.net.photosBroken = true;
		await syncNow();
		expect(get(syncState).status).toBe('error');
		expect(hike().distanceM).toBe(6305);
	});
});

describe('figures from terrain that has been put right since', () => {
	it('are read again once from the terrain here, on the account too', async () => {
		const { made } = await oldHike();
		await syncNow();
		expect(hike().ascentM).toBeGreaterThan(100);
		map.edition = 2;
		map.read = flat(700);
		await syncNow();
		expect(hike()).toMatchObject({ ascentM: 0, measuredOn: 203, pending: false, updatedAt: made.updatedAt, line: { terrain: 2 } });
		expect(server.hike('h1')).toMatchObject({ ascentM: 0, figuresMark: 203 });
		const n = sent();
		map.read = async () => { throw new Error('read twice'); };
		await syncNow();
		expect(sent()).toBe(n);
		expect(files()).toBe(1);
	});

	/** The account as a device on the corrected map (edition 2) left it: the same copy, with a climb of 700 m. */
	async function corrected(over: Partial<tracks.WholeLine> = {}, mapped = true) {
		map.published = false;
		await oldHike(over, mapped);
		await syncNow();
		const row = server.hikes.get('h1')!;
		row.hike = { ...row.hike, ascentM: 700, figuresMark: 203, revision: 50 };
		server.hikePuts.length = 0;
	}

	it.each([['older', 1], ['unknown', undefined]])('a phone on %s terrain sends no figures of its own', async (_, edition) => {
		await corrected();
		map.edition = edition;
		map.read = flat(300);
		await tracks.applyLine('h1', (c) => ({ ...c, terrain: undefined }));
		await syncNow();
		await tracks.giveHeights('h1', Object.assign(map.read, { edition, published: false }));
		await syncNow();
		expect(sent()).toBe(0);
		expect(hike()).toMatchObject({ ascentM: 700, measuredOn: 203 });
		// A change made here goes up with the figures the account has, and says which map they are of.
		await updateHike('h1', { title: 'Mine' });
		await syncNow();
		expect(server.hike('h1')).toMatchObject({ title: 'Mine', ascentM: 700, figuresMark: 203 });
	});

	it("a phone on older terrain that has yet to give a recording the map's heights keeps the account's figures", async () => {
		await corrected({}, false);
		await syncNow();
		await tracks.giveHeights('h1', Object.assign(flat(300), { edition: 1, published: false }));
		expect(hike()).toMatchObject({ ascentM: 700, measuredOn: 203, pending: false, line: { heightsFrom: 'map', terrain: 1 } });
		await syncNow();
		expect(server.hike('h1')).toMatchObject({ ascentM: 700, figuresMark: 203 });
	});

	it('figures of newer terrain than this app knows are left alone', async () => {
		await corrected();
		map.published = true;
		map.read = flat(300);
		await syncNow();
		await syncNow();
		expect(sent()).toBe(0);
		expect(server.hike('h1')).toMatchObject({ ascentM: 700, figuresMark: 203 });
	});

	it("heights an older phone read while a newer map's went to the account give way to them", async () => {
		await corrected({ source: 'imported' });
		const row = server.hikes.get('h1')!;
		row.hike = { ...row.hike, updatedAt: '2026-12-22T09:00:00Z' };
		await tracks.applyLine('h1', (c) => ({ ...c, pending: true, uploaded: false, nextTryAt: Date.now() + 60_000 }));
		await syncNow();
		expect(hike()).toMatchObject({ ascentM: 700, measuredOn: 203, pending: false, updatedAt: '2026-12-22T09:00:00.000Z', line: { uploaded: true } });
	});

	it.each([['older', 1, false], ['the corrected', 2, true]] as const)("a drawn line's old points on a second device, on %s terrain, do not undo the hike put right", async (_, edition, published) => {
		// The points hold the heights of the old map, and this device was never told they are the map's.
		await corrected({ source: 'imported' }, false);
		await tracks.applyLine('h1', (c) => ({ ...c, segments: walk.segments.map((s, i) => s.map((p, k): typeof p => [p[0], p[1], k === 9 ? 4100 : walk.ground[i][k], p[3]])) }));
		map.edition = edition;
		map.published = published;
		// The terrain cannot be read yet.
		await syncNow();
		expect(sent()).toBe(0);
		expect(line().heightsFrom).toBe('map');
		expect(Math.max(...line().segments.flat().map((p) => p[2]!))).toBeLessThan(3500);
		if (published) return;
		map.read = flat(300);
		await syncNow();
		expect(sent()).toBe(0);
		expect(server.hike('h1')).toMatchObject({ ascentM: 700, figuresMark: 203 });
	});

	it('a line the map has no terrain for is asked about once', async () => {
		await oldHike();
		map.edition = 2;
		let reads = 0;
		map.read = async () => { reads++; return null; };
		await syncNow();
		const once = reads;
		expect(once).toBeGreaterThan(0);
		await syncNow();
		expect(reads).toBe(once);
	});

	it.each([['a newer', 1, 0], ['an older', -1, 1]])("figures measured in %s way than this app's are left alone, or put right once", async (_, by, puts) => {
		await corrected();
		const row = server.hikes.get('h1')!;
		row.hike = { ...row.hike, figuresMark: tracks.figuresMark({ heightsFrom: 'map', terrain: 2 }) + by, revision: 60 };
		Object.assign(map, { edition: 2, published: true, read: flat(700) });
		for (let i = 0; i < 3; i++) await syncNow();
		expect(sent()).toBe(puts);
	});

	/** Eight rounds of two phones that take turns: each keeps its own copy of the hike, the heights and how far it has read. */
	async function rounds(a: (t: tracks.WholeLine) => tracks.WholeLine, b: (t: tracks.WholeLine) => tracks.WholeLine) {
		const take = async () => ({ h: structuredClone(hike()), points: structuredClone({ id: 'h1', segments: line().segments, marks: line().marks, mapHeights: line().mapHeights }), cursor: await getMeta<number>('syncCursor:user-a') });
		const put = async (d: Awaited<ReturnType<typeof take>>) => {
			await replaceAll({ hikes: [structuredClone(d.h)], routeNotes: [], points: [structuredClone(d.points)] });
			await setMeta('syncCursor:user-a', d.cursor ?? 0);
		};
		const start = await take();
		const phones = [];
		for (const own of [a, b]) {
			await put(start);
			await tracks.applyLine('h1', own);
			phones.push(await take());
		}
		server.hikePuts.length = 0;
		const climbs: (number | null)[] = [];
		for (let round = 0; round < 8; round++) {
			await put(phones[round % 2]);
			await syncNow();
			phones[round % 2] = await take();
			climbs.push(server.hike('h1')!.ascentM);
		}
		return { sent: sent(), climbs, ascents: phones.map((p) => p.h.ascentM) };
	}
	const steps = (t: tracks.WholeLine, up: number) => t.segments.map((s) => s.map((_, i) => 700 + (up * i) / s.length));
	const onNew = (up: number) => (t: tracks.WholeLine): tracks.WholeLine => ({ ...t, heightsFrom: 'map', terrain: 2, mapHeights: steps(t, up) });

	it('two phones on the same map settle on the first figures, whatever each makes of its own heights', async () => {
		map.published = false;
		await oldHike();
		await syncNow();
		Object.assign(map, { edition: 2, published: true, read: flat(700) });
		const { sent: n, climbs, ascents } = await rounds(onNew(300), onNew(0));
		expect(n).toBe(1);
		expect(new Set(climbs).size).toBe(1);
		expect(ascents).toEqual([climbs[0], climbs[0]]);
	});

	it('a phone whose clock runs fast sends a climb put right once', async () => {
		server.net.clock = '2026-12-20T09:00:00.123Z';
		map.published = false;
		await oldHike();
		await syncNow();
		expect(server.hike('h1')!.updatedAt).toBe('2026-12-20T09:00:00.123Z');
		Object.assign(map, { edition: 2, published: true, read: flat(700) });
		const { sent: n, climbs } = await rounds(onNew(300), onNew(300));
		expect(n).toBe(1);
		expect(server.hike('h1')).toMatchObject({ figuresMark: 203, ascentM: climbs[0] });
	});
});
