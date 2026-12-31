import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { configureSession, signIn, signOut } from '$lib/account/session';
import { syntheticWalk } from '$lib/hike/fixtures/synthetic-walk';
import { getAllOwnRoutes, getAllPoints, getMeta, resetDbForTests, setMeta } from '$lib/journal/db';
import { exportAll } from '$lib/journal/export-all';
import { deleteHike, hikes, journalLoaded, logHike, removeLine, setClockForTests, updateHike } from '$lib/journal/store';
import { hydrateOutbox } from '$lib/reports/outbox';
import { BASE, fakeAccount, memoryStorage, QUOTA_FULL, type FakeAccount, type HikeWrite, type RouteWrite } from '$lib/sync/fake-account';
import { requeueRefused, syncNow, syncState } from '$lib/sync/sync';
import { decodeTrackFile, encodeTrackFile } from '$lib/tracks/file';
import type { ParsedTrack } from '$lib/tracks/gpx';
import type { DemTile } from '$lib/tracks/heights';
import * as tracks from '$lib/tracks/store';
import { trackOf } from './fixtures';
import { pointsHere } from './points';
import { addRoutes, applyRoute, deleteRoute, ownRouteRecords, renameRoute, setRouteVisible, walkedRoute } from './routes';
import { ownRoutes } from './store';
import { clearLibrary } from './seed-fixtures';

const map = vi.hoisted(() => ({ edition: 1 as number | undefined, published: true, read: async (): Promise<DemTile | null> => null }));
vi.mock('$lib/tracks/terrain-reader', () => ({ terrainReader: () => Object.assign(() => map.read(), { edition: map.edition, published: map.published }) }));

const T = Date.parse('2026-12-01T06:00:00Z');
// 0.001 deg of latitude is 111.2 m.
const climb: ParsedTrack = {
	name: 'Climb',
	segments: [
		[[19.3, -33.4, 100, T], [19.3, -33.401, 150, T + 60_000], [19.3, -33.402, 140, T + 120_000]],
		[[19.31, -33.41, 140, T + 200_000], [19.31, -33.411, 200, T + 260_000]]
	],
	marks: [{ lon: 19.3, lat: -33.4005, name: 'Spring' }]
};

let server: FakeAccount;
let tick = 0;
let ahead = 0;
const realNow = Date.now.bind(Date);
const signInAs = (k: 'a' | 'b') => signIn(`${k}@example.com`, 'a-long-password');
const route = (id: string) => get(ownRouteRecords).find((r) => r.id === id);
const points = (id: string) => get(pointsHere).get(id);
/** What was said of routes and their files, without what was asked for. */
const sent = () => server.log.filter((l) => /^(route-upload|r2put|route):/.test(l));
const status = () => get(syncState).status;

beforeEach(async () => {
	Object.assign(map, { edition: 1, published: true, read: async () => null });
	tick = 0;
	ahead = 0;
	// Time stands still unless a test moves it.
	const base = realNow();
	vi.spyOn(Date, 'now').mockImplementation(() => base + ahead);
	setClockForTests(() => new Date(Date.parse('2026-12-21T12:00:00.000Z') + 1000 * tick++).toISOString());
	await resetDbForTests();
	await new Promise<void>((resolve, reject) => {
		const req = indexedDB.deleteDatabase('kaapspoor');
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
	await hydrateOutbox();
	await tracks.resetTracksForTests();
	await clearLibrary();
	journalLoaded.set(true);
	server = fakeAccount();
	server.net.clock = '2027-06-01T00:00:00.000Z';
	vi.stubGlobal('fetch', server.fetch);
	configureSession({ storage: memoryStorage(), fetch: server.fetch, baseUrl: BASE });
});
afterEach(async () => {
	await syncNow();
	await signOut();
	expect(server.oldCalls).toEqual([]);
	setClockForTests(null);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const write = (over: Partial<RouteWrite> = {}): RouteWrite => ({
	name: 'Climb', source: 'IMPORTED', addedAt: '2026-12-01T08:00:00Z', distanceM: 333.6, ascentM: 110, bbox: [19.3, -33.411, 19.31, -33.4],
	line: [[[19.3, -33.4], [19.3, -33.402]]], terrain: null, updatedAt: '2026-12-01T09:00:00Z', deleted: false, ...over
});
/** The route as the account has it, changed on another phone. */
function theirs(id: string, over: Partial<RouteWrite>) {
	const { id: _i, revision: _r, fileBytes: _f, ...now } = server.route(id)!;
	return server.putRoute('user-a', id, { ...now, updatedAt: '2026-12-21T13:00:00.000Z', ...over });
}
/** A route saved on another phone, file and record. */
async function elsewhere(over: Partial<RouteWrite> = {}, id: string = crypto.randomUUID()) {
	server.putFile('user-a', id, await encodeTrackFile(trackOf({ id, ...climb })));
	server.putRoute('user-a', id, write(over));
	return id;
}
/** "I walked this" done on another phone: the hike takes the route's file. */
const walkedElsewhere = (fileId: string, id: string = crypto.randomUUID()) => server.putHike('user-a', id, {
	routeId: null, title: 'Walked it', description: '', hideEnds: false, date: '2026-12-01', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE', plan: null, review: null,
	startedAt: null, finishedAt: null, shareConfirmed: false, updatedAt: '2026-12-21T13:00:00.000Z', deleted: false, distanceM: 333.6, ascentM: 110, movingS: 180, figuresMark: null,
	line: { fileId, source: 'IMPORTED', startedAt: null, endedAt: null, bbox: [19.3, -33.411, 19.31, -33.4], line: [[[19.3, -33.4], [19.3, -33.402]]] }
} as HikeWrite);
/** One route, on this phone and on the account. */
async function synced(t: ParsedTrack = climb) {
	await signInAs('a');
	const [r] = await addRoutes([t]);
	await syncNow();
	expect(route(r.id)).toMatchObject({ pending: false, uploaded: true });
	server.log.length = server.routePuts.length = 0;
	return r;
}
/** This phone as a new one: nothing here of the route, and the account not yet read. */
async function forget(id: string) {
	await applyRoute(id, () => null);
	await setMeta('routeCursor:user-a', 0);
}

describe('routes to follow sync', () => {
	it('push uploads the file before the record, then marks it synced', async () => {
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		expect(get(syncState).routePendingCount).toBe(1);
		await syncNow();
		expect(sent()).toEqual([`route-upload:${r.id}`, `r2put:${r.id}`, `route:${r.id}`]);
		expect(route(r.id)).toMatchObject({ pending: false, uploaded: true, owner: 'user-a', visible: true, updatedAt: r.updatedAt });
		expect(route(r.id)).not.toHaveProperty('syncError');
		expect(points(r.id)!.segments).toEqual(climb.segments);
		// The body is what the account takes, field by field: nothing that is this phone's own.
		expect(server.routePuts.map((p) => p.body)).toEqual([{
			name: 'Climb', source: 'IMPORTED', addedAt: new Date(r.addedAt).toISOString(), distanceM: r.distanceM, ascentM: 110, bbox: [19.3, -33.411, 19.31, -33.4],
			line: [[[19.3, -33.4], [19.3, -33.402]], [[19.31, -33.41], [19.31, -33.411]]], terrain: null, updatedAt: r.updatedAt, deleted: false
		}]);
		expect(await decodeTrackFile(server.objects.get(server.key('user-a', r.id))!)).toEqual({ segments: climb.segments, marks: climb.marks });
		expect(get(syncState)).toMatchObject({ status: 'idle', routePendingCount: 0, routeErrorCount: 0 });
		// Nothing left to send, and nothing to fetch.
		await syncNow();
		expect(sent()).toHaveLength(3);
		expect(server.log.filter((l) => /^(route-file|r2get)/.test(l))).toEqual([]);
	});

	it.each([
		['storage fails', () => { server.net.r2Put = 503; }, () => { server.net.r2Put = 200; }],
		['the address is not confirmed', () => { server.net.verified = false; }, () => { server.net.verified = true; }],
		['too many were sent in an hour', () => { server.net.uploadsAnHour = 0; }, () => { server.net.uploadsAnHour = 30; }]
	])('a route whose upload failed retries after its backoff, not before: %s', async (what, breakIt, mendIt) => {
		const held = { 'storage fails': undefined, 'the address is not confirmed': 'unverified', 'too many were sent in an hour': 'too-many' }[what];
		const tries = () => sent().filter((l) => l.startsWith('route-upload')).length;
		const start = Date.now();
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		breakIt();
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: true, uploaded: false, attempts: 1, nextTryAt: start + 30_000 });
		expect(route(r.id)!.syncError).toBeUndefined();
		expect(route(r.id)!.held).toBe(held);
		expect(server.route(r.id)).toBeUndefined();
		expect(get(syncState)).toMatchObject({ status: 'idle', routePendingCount: 1 });

		mendIt();
		ahead = 20_000;
		await syncNow();
		expect(tries()).toBe(1);
		// A second failure waits twice as long.
		breakIt();
		ahead = 31_000;
		await syncNow();
		expect(route(r.id)).toMatchObject({ attempts: 2, nextTryAt: start + 31_000 + 60_000 });
		mendIt();
		ahead = 92_000;
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: false, uploaded: true });
		for (const k of ['attempts', 'nextTryAt', 'held']) expect(route(r.id)).not.toHaveProperty(k);
	});

	it('the backoff survives a restart', async () => {
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		server.net.r2Put = 503;
		await syncNow();
		server.net.r2Put = 200;
		await tracks.resetTracksForTests();
		await syncNow();
		expect(sent().filter((l) => l.startsWith('r2put'))).toHaveLength(1);
		expect(route(r.id)).toMatchObject({ pending: true, attempts: 1 });
	});

	it('409 file-missing sets uploaded false and a run after its wait uploads again', async () => {
		const r = await synced();
		// Storage lost the file; the phone thinks it is there and renames the route.
		server.objects.clear();
		await renameRoute(r.id, 'Day one');
		await syncNow();
		expect(sent()).toEqual([`route:${r.id}`]);
		expect(route(r.id)).toMatchObject({ pending: true, uploaded: false, name: 'Day one' });
		expect(route(r.id)!.syncError).toBeUndefined();
		expect(points(r.id)!.segments).toEqual(climb.segments);
		ahead = 31_000;
		await syncNow();
		expect(sent()).toEqual([`route:${r.id}`, `route-upload:${r.id}`, `r2put:${r.id}`, `route:${r.id}`]);
		expect(route(r.id)).toMatchObject({ pending: false, uploaded: true });
		expect(server.route(r.id)!.name).toBe('Day one');
	});

	it('storage that keeps losing the file is asked less and less, however often the app syncs', async () => {
		const start = Date.now();
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		// Every file that goes up is lost at once.
		server.objects.set = function (this: Map<string, Blob>) { return this; } as typeof server.objects.set;
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: true, uploaded: false, attempts: 1, nextTryAt: start + 30_000 });
		for (ahead = 30_000; ahead <= 32 * 60_000; ahead += 30_000) await syncNow();
		// At 0, 30 s, 90 s, 3 min 30, 7 min 30, 15 min 30 and 31 min 30.
		expect(sent().filter((l) => l.startsWith('route-upload'))).toHaveLength(7);
		delete (server.objects as Partial<typeof server.objects>).set;
		ahead = 3 * 60 * 60_000;
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: false, uploaded: true });
		expect(route(r.id)).not.toHaveProperty('attempts');
	});

	it('first sign-in uploads the routes from before it once; a second sign-in sends nothing', async () => {
		const [r] = await addRoutes([climb]);
		await syncNow();
		expect(server.log).toEqual([]);
		await signInAs('a');
		await syncNow();
		expect(sent()).toEqual([`route-upload:${r.id}`, `r2put:${r.id}`, `route:${r.id}`]);
		expect(route(r.id)).toMatchObject({ owner: 'user-a', pending: false });
		await signOut();
		await signInAs('a');
		server.log.length = 0;
		await syncNow();
		expect(sent()).toEqual([]);
	});

	it("another account's routes are hidden and not pushed while I'm signed in", async () => {
		const r = await synced();
		// Renamed with no signal: waiting to sync, for Anele.
		server.net.down = true;
		await renameRoute(r.id, 'Mine');
		await syncNow();
		server.net.down = false;
		await signOut();
		await signInAs('b');
		expect(get(ownRoutes)).toEqual([]);
		await syncNow();
		expect(sent()).toEqual([]);
		expect(route(r.id)).toMatchObject({ owner: 'user-a', pending: true, name: 'Mine' });
		await signOut();
		await signInAs('a');
		expect(get(ownRoutes).map((x) => x.id)).toEqual([r.id]);
	});

	it('pull on a new phone stores the record, then downloads the file', async () => {
		const id = await elsewhere({ source: 'RECORDED' });
		// The first try at the file fails: the record waits for it, and is listed and drawn once it can be.
		server.net.r2Get = 500;
		await signInAs('a');
		await syncNow();
		expect(route(id)).toMatchObject({
			name: 'Climb', source: 'recorded', owner: 'user-a', pending: false, uploaded: true, needsFile: true, addedAt: Date.parse('2026-12-01T08:00:00Z'),
			distanceM: 333.6, ascentM: 110, bbox: [19.3, -33.411, 19.31, -33.4], visible: true, updatedAt: '2026-12-01T09:00:00.000Z'
		});
		expect(points(id)).toBeUndefined();
		expect(get(tracks.trackRecords)).toMatchObject([{ id, needsFile: true, segments: [] }]);

		server.net.r2Get = 200;
		await syncNow();
		expect(route(id)).toMatchObject({ needsFile: false, pending: false });
		expect(points(id)).toMatchObject({ segments: climb.segments, marks: climb.marks });
		expect((await getAllPoints()).map((p) => p.id)).toEqual([id]);
		// It came from the account: nothing goes back up.
		expect(sent()).toEqual([]);
	});

	it('all the pages of the account are read, and a second run asks only for what is new', async () => {
		for (const n of [1, 2, 3]) await elsewhere({ name: `Day ${n}` });
		server.setPageSize(2);
		await signInAs('a');
		await syncNow();
		expect(get(ownRouteRecords).map((r) => r.name).sort()).toEqual(['Day 1', 'Day 2', 'Day 3']);
		await syncNow();
		expect(server.routeGets.map((g) => g.since)).toEqual([0, 2, 3]);
	});

	it('the first read of the routes is of all there are, however far the old lines had been read', async () => {
		await elsewhere({ name: 'Heard of before' });
		await elsewhere({ name: 'New' });
		await setMeta('trackCursor:user-a', 1);
		await signInAs('a');
		await syncNow();
		expect(server.routeGets[0].since).toBe(0);
		expect(get(ownRouteRecords).map((r) => r.name).sort()).toEqual(['Heard of before', 'New']);
		expect(await getMeta('routeCursor:user-a')).toBe(2);
		await syncNow();
		expect(server.routeGets.at(-1)!.since).toBe(2);
	});

	it('pull keeps the points the phone has and a newer local edit', async () => {
		const r = await synced();
		theirs(r.id, { name: 'From the other phone' });
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'From the other phone', pending: false });
		expect(route(r.id)!.needsFile).toBeFalsy();
		expect(points(r.id)).toMatchObject({ segments: climb.segments, marks: climb.marks });
		// Renamed here later, with no signal; the other phone's older rename does not win.
		setClockForTests(() => '2026-12-21T15:00:00.000Z');
		await renameRoute(r.id, 'Mine');
		theirs(r.id, { name: 'Older', updatedAt: '2026-12-21T14:00:00.000Z' });
		// Not sent this time, only read.
		await applyRoute(r.id, (c) => ({ ...c!, nextTryAt: Date.now() + 1000 }));
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Mine', pending: true });
		ahead = 2000;
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Mine', pending: false });
		expect(server.route(r.id)!.name).toBe('Mine');
	});

	it('an instant without its zero millis is the same time, not a later one', async () => {
		const r = await synced();
		setClockForTests(() => '2026-12-21T15:00:00.001Z');
		await renameRoute(r.id, 'Mine');
		await applyRoute(r.id, (c) => ({ ...c!, nextTryAt: Date.now() + 1000 }));
		// "15:00:00Z" sorts after "15:00:00.001Z" as text.
		theirs(r.id, { name: 'A moment before', updatedAt: '2026-12-21T15:00:00.000Z' });
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Mine', pending: true });
	});

	it('a pull does not undo a change to the points still waiting to go up', async () => {
		const r = await synced();
		// Heights changed here (the file must go up again), and the upload fails.
		const changed = climb.segments.map((s) => s.map(([lon, lat, , at]): typeof s[number] => [lon, lat, 500, at]));
		await tracks.applyLine(r.id, (c) => ({ ...c, segments: changed, ascentM: 999, pending: true, uploaded: false }));
		server.net.r2Put = 503;
		theirs(r.id, { name: 'Renamed elsewhere' });
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Renamed elsewhere', ascentM: 999, pending: true, uploaded: false, attempts: 1, updatedAt: '2026-12-21T13:00:00.000Z' });
		expect(points(r.id)!.segments).toEqual(changed);
		server.net.r2Put = 200;
		ahead = 31_000;
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: false, uploaded: true, ascentM: 999, name: 'Renamed elsewhere' });
		expect(server.route(r.id)).toMatchObject({ ascentM: 999, name: 'Renamed elsewhere' });
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', r.id))!)).segments).toEqual(changed);
	});

	it.each(['up', 'down'])('storage out of reach on the way %s leaves the route waiting, and the run goes on', async (way) => {
		const id = way === 'down' ? await elsewhere() : (await addRoutes([climb]))[0].id;
		server.net.r2Down = true;
		await signInAs('a');
		await syncNow();
		expect(status()).toBe('idle');
		expect(server.log).toContain('photos:get');
		// One that could not go up waits, as each try counts towards the uploads of an hour.
		expect(route(id)).toMatchObject(way === 'down' ? { needsFile: true } : { pending: true, uploaded: false, attempts: 1, nextTryAt: Date.now() + 30_000 });
		server.net.r2Down = false;
		await syncNow();
		expect(route(id)!.uploaded).toBe(way === 'down');
		ahead = 31_000;
		await syncNow();
		expect(route(id)).toMatchObject({ pending: false, uploaded: true });
		expect(points(id)!.segments).toEqual(climb.segments);
	});

	it('a pulled tombstone removes the local route, and its points', async () => {
		const r = await synced();
		theirs(r.id, { deleted: true });
		await syncNow();
		expect(route(r.id)).toBeUndefined();
		expect(points(r.id)).toBeUndefined();
		expect([await getAllOwnRoutes(), await getAllPoints()]).toEqual([[], []]);
	});

	it.each(['pull', 'push'])('a tombstone removes a route changed here since, that waits to go up: heard of in the %s', async (by) => {
		const r = await synced();
		theirs(r.id, { deleted: true });
		setClockForTests(() => '2026-12-21T15:00:00.000Z');
		await renameRoute(r.id, 'Mine');
		if (by === 'pull') await applyRoute(r.id, (c) => ({ ...c!, nextTryAt: Date.now() + 1000 }));
		await syncNow();
		expect(sent()).toHaveLength(by === 'pull' ? 0 : 1);
		expect(route(r.id)).toBeUndefined();
		expect(points(r.id)).toBeUndefined();
		expect(server.route(r.id)!.deleted).toBe(true);
	});

	it('a pulled live route does not replace a deletion waiting to go up, though it is the later', async () => {
		const r = await synced();
		await deleteRoute(r.id);
		theirs(r.id, { name: 'Renamed elsewhere', updatedAt: '2027-01-01T00:00:00.000Z' });
		server.fail.add(r.id);
		await syncNow();
		expect(server.log).toContain('routes:get');
		expect(route(r.id)).toMatchObject({ deleted: true, pending: true });
		server.fail.clear();
		await syncNow();
		expect(route(r.id)).toBeUndefined();
		expect(server.route(r.id)!.deleted).toBe(true);
	});

	it('deleting a synced route sends the tombstone, and the record goes when the server has it', async () => {
		const r = await synced();
		await deleteRoute(r.id);
		const at = route(r.id)!.updatedAt;
		expect(route(r.id)).toMatchObject({ deleted: true, pending: true });
		await syncNow();
		// A body the server takes even when it never held the route: a create as a tombstone.
		expect(server.routePuts.map((p) => p.body)).toEqual([{
			name: 'Climb', source: 'IMPORTED', addedAt: new Date(r.addedAt).toISOString(), distanceM: 0, ascentM: null, bbox: null, line: null, terrain: null, updatedAt: at, deleted: true
		}]);
		expect(route(r.id)).toBeUndefined();
		expect(server.route(r.id)!.deleted).toBe(true);
		expect(server.objects.size).toBe(0);
	});

	it.each([
		['the id is another person\u2019s', (id: string) => {
			server.putFile('user-b', id, new Blob(['x']));
			server.putRoute('user-b', id, write());
		}, 'This route id is already in use.'],
		['the file is too large', () => { server.net.maxFile = 10; }, "Say how big the line's file is: at most 5 MB."],
		['the account is full', () => { server.net.quota = 10; }, QUOTA_FULL]
	])('a refused route keeps its points, shows why, and is tried again on the next sign-in: %s', async (_, breakIt, says) => {
		await signInAs('a');
		// The name goes up cut to the server's limit, so this one is accepted.
		const [long] = await addRoutes([{ ...climb, name: 'x'.repeat(130) }]);
		await syncNow();
		expect(route(long.id)).toMatchObject({ pending: false });
		expect(server.route(long.id)!.name).toHaveLength(120);

		const [r] = await addRoutes([climb]);
		breakIt(r.id);
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: false, syncError: says });
		expect(points(r.id)!.segments).toEqual(climb.segments);
		expect(get(syncState)).toMatchObject({ status: 'idle', routeErrorCount: 1, routePendingCount: 0 });
		const n = sent().length;
		ahead = 3 * 60 * 60_000;
		await syncNow();
		expect(sent()).toHaveLength(n);
		await requeueRefused('user-a');
		expect(route(r.id)).toMatchObject({ pending: true });
		server.net.maxFile = 5_000_000;
		server.net.quota = 200_000_000;
		server.routes.delete(r.id);
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: false, uploaded: true });
		expect(route(r.id)).not.toHaveProperty('syncError');
	});

	it('a route the server answers 500 backs off; the other routes and the hikes still go up', async () => {
		await signInAs('a');
		const [bad, good] = await addRoutes([climb, { ...climb, name: 'Other' }]);
		server.fail.add(bad.id);
		const h = await logHike({ routeId: 'r-1', date: '2026-12-21', notes: '' });
		await syncNow();
		expect(get(hikes).get(h.id)).toMatchObject({ pending: false });
		expect(route(bad.id)).toMatchObject({ pending: true, uploaded: true, attempts: 1, nextTryAt: Date.now() + 30_000 });
		expect(route(good.id)).toMatchObject({ pending: false, uploaded: true });
		expect(status()).toBe('idle');
		server.fail.clear();
	});

	it('an unexpected failure in the route phase still does the rest, then reports an error', async () => {
		await signInAs('a');
		const [bad, good] = await addRoutes([climb, { ...climb, name: 'Other' }]);
		server.garble.add(bad.id);
		await syncNow();
		expect(route(good.id)).toMatchObject({ pending: false });
		expect(server.log).toEqual(expect.arrayContaining(['hikes:get', 'routes:get', 'visits:get', 'photos:get']));
		expect(status()).toBe('error');
		server.garble.clear();
		server.net.routePullBroken = true;
		server.log.length = 0;
		await syncNow();
		expect(server.log).toContain('photos:get');
		expect(status()).toBe('error');
	});

	it('a route changed while it was being sent goes again', async () => {
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		const { log } = server;
		let done = false;
		// Renamed as its record is on the way.
		log.push = (...l: string[]) => {
			if (l[0] === `route:${r.id}` && !done) { done = true; void renameRoute(r.id, 'Meanwhile'); }
			return Array.prototype.push.apply(log, l);
		};
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Meanwhile', pending: true, owner: 'user-a' });
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Meanwhile', pending: false });
		expect(server.route(r.id)!.name).toBe('Meanwhile');
		expect(sent().filter((l) => l.startsWith('r2put'))).toHaveLength(1);
	});

	/** Does this once, when the first file has reached storage and before the app hears so. */
	function duringUpload(what: () => Promise<unknown>) {
		let done = false;
		vi.stubGlobal('fetch', (async (...a: Parameters<typeof fetch>) => {
			const res = await server.fetch(...a);
			if (!done && a[1]?.method === 'PUT') { done = true; await what(); }
			return res;
		}) as typeof fetch);
	}

	it('a route whose points change while its file goes up sends the file again, before the record', async () => {
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		const changed = climb.segments.map((s) => s.map(([lon, lat, , at]): typeof s[number] => [lon, lat, 500, at]));
		duringUpload(() => tracks.applyLine(r.id, (c) => ({ ...c, segments: changed, ascentM: 0 })));
		await syncNow();
		expect(sent()).toEqual([`route-upload:${r.id}`, `r2put:${r.id}`]);
		expect(route(r.id)).toMatchObject({ owner: 'user-a', pending: true, uploaded: false });
		await syncNow();
		expect(sent().slice(2)).toEqual([`route-upload:${r.id}`, `r2put:${r.id}`, `route:${r.id}`]);
		expect(route(r.id)).toMatchObject({ pending: false, uploaded: true });
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', r.id))!)).segments).toEqual(changed);
	});

	it('signing out while the file goes up ends the run, and the route is theirs, not the next person\u2019s', async () => {
		const [r] = await addRoutes([climb]);
		await signInAs('a');
		duringUpload(() => signOut());
		await syncNow();
		expect(sent()).toEqual([`route-upload:${r.id}`, `r2put:${r.id}`]);
		expect(route(r.id)).toMatchObject({ owner: 'user-a', pending: true, uploaded: true });
		await signInAs('b');
		await syncNow();
		expect(sent()).toHaveLength(2);
		expect(get(ownRoutes)).toEqual([]);
		await signOut();
		await signInAs('a');
		await syncNow();
		// Its file is there already.
		expect(sent().slice(2)).toEqual([`route:${r.id}`]);
		expect(route(r.id)).toMatchObject({ pending: false });
	});

	it('whether it is drawn is never sent, nor lost to what the account has', async () => {
		const r = await synced();
		await setRouteVisible(r.id, false);
		await syncNow();
		expect(sent()).toEqual([]);
		theirs(r.id, { name: 'Renamed elsewhere' });
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Renamed elsewhere', visible: false });
	});

	it('410 stops the run and says to update', async () => {
		await signInAs('a');
		await addRoutes([climb]);
		server.net.gone = ['/api/v2/routes'];
		await syncNow();
		expect(get(syncState)).toMatchObject({ status: 'error', message: 'This version can no longer sync. Update the app.' });
		expect(server.log).not.toContain('photos:get');
		server.net.gone = [];
	});

	it('an export has a route whose file is only on the account, or says that it could not be had', async () => {
		const id = await elsewhere();
		server.net.r2Get = 500;
		await signInAs('a');
		await syncNow();
		expect((await exportAll()).leftOut).toBe(1);
		server.net.r2Get = 200;
		const made = await exportAll();
		expect(made.leftOut).toBe(0);
		expect(made.json).toContain('Climb');
		expect(points(id)!.segments).toEqual(climb.segments);
	});
});

describe('a route whose line a hike has', () => {
	it("a route the account made a hike's line goes from here when its tombstone comes", async () => {
		const r = await synced();
		walkedElsewhere(r.id, 'h9');
		expect(server.route(r.id)!.deleted).toBe(true);
		await syncNow();
		expect(route(r.id)).toBeUndefined();
		expect(await getAllOwnRoutes()).toEqual([]);
		expect(get(hikes).get('h9')).toMatchObject({ line: { fileId: r.id, uploaded: true } });
		// Its points are the hike's now: not fetched again, on the device too.
		expect(points(r.id)!.segments).toEqual(climb.segments);
		expect((await getAllPoints()).map((p) => p.id)).toEqual([r.id]);
		expect(server.log.filter((l) => l.startsWith('r2'))).toEqual([]);
	});

	it('one renamed here meanwhile goes too, and the hike heard of after it has the points', async () => {
		const r = await synced();
		await setRouteVisible(r.id, false);
		walkedElsewhere(r.id, 'h9');
		await renameRoute(r.id, 'Mine');
		await syncNow();
		// The answer to the rename is the tombstone, before the hike is read.
		expect(server.log.indexOf(`route:${r.id}`)).toBeLessThan(server.log.indexOf('hikes:get'));
		expect(route(r.id)).toBeUndefined();
		expect(get(hikes).get('h9')).toMatchObject({ visible: false, line: { fileId: r.id } });
		expect(points(r.id)!.segments).toEqual(climb.segments);
		expect(server.log.filter((l) => l.startsWith('r2'))).toEqual([]);
	});

	it('one walked here goes as the hike does, and what is left of it is never sent', async () => {
		const r = await synced();
		// The hike cannot be sent yet: the route the account still has does not come back.
		const h = await walkedRoute(r.id, '2026-12-01', 'PRIVATE');
		server.refuse.add(h.id);
		theirs(r.id, { name: 'Renamed elsewhere' });
		await syncNow();
		expect(get(ownRoutes)).toEqual([]);
		expect(server.log.filter((l) => l.startsWith('route:'))).toEqual([]);
		expect(server.route(r.id)!.deleted).toBe(false);
		server.refuse.clear();
		await updateHike(h.id, { notes: 'windy' });
		await syncNow();
		expect(server.hike(h.id)!.line!.fileId).toBe(r.id);
		expect(server.route(r.id)!.deleted).toBe(true);
		expect(server.log.filter((l) => l.startsWith('route:'))).toEqual([]);
		expect(await getAllOwnRoutes()).toEqual([]);
		expect(points(r.id)!.segments).toEqual(climb.segments);
	});

	it.each([['deleted', deleteHike], ['left without its line', removeLine]])('one walked here whose hike is %s before it was sent is deleted on the account', async (_, undo) => {
		const r = await synced();
		const h = await walkedRoute(r.id, '2026-12-01', 'PRIVATE');
		await undo(h.id);
		// While the hikes are not read, nobody knows which lines they have.
		journalLoaded.set(false);
		await syncNow();
		expect(server.route(r.id)!.deleted).toBe(false);
		journalLoaded.set(true);
		await syncNow();
		expect(server.route(r.id)!.deleted).toBe(true);
		expect(server.objects.size).toBe(0);
		expect(await getAllOwnRoutes()).toEqual([]);
		expect(sent()).toEqual([`route:${r.id}`]);
	});

	it('one that the account has and this phone knows only by its hike is not made here', async () => {
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		const h = await walkedRoute(r.id, '2026-12-01', 'PRIVATE');
		expect(route(r.id)?.deleted ?? true).toBe(true);
		await applyRoute(r.id, () => null);
		server.refuse.add(h.id);
		await elsewhere({}, r.id);
		await syncNow();
		expect(route(r.id)).toBeUndefined();
		expect(points(r.id)!.segments).toEqual(climb.segments);
		server.refuse.clear();
	});

	it('the account refuses a route under the file of a hike: it stays here with why, and is not sent for ever', async () => {
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		server.putFile('user-a', r.id, await encodeTrackFile(trackOf({ id: r.id, ...climb })));
		walkedElsewhere(r.id, 'h9');
		server.net.hikePullBroken = true;
		await syncNow();
		expect(route(r.id)).toMatchObject({ deleted: false, pending: false, syncError: 'A hike has that line.' });
		expect(points(r.id)!.segments).toEqual(climb.segments);
		ahead = 3 * 60 * 60_000;
		await syncNow();
		expect(sent()).toEqual([`route-upload:${r.id}`]);
		// Its file sent before the hike had it: the record is refused the same.
		await applyRoute(r.id, (c) => { const { syncError: _s, ...rest } = c!; return { ...rest, uploaded: true, pending: true }; });
		await syncNow();
		expect(route(r.id)).toMatchObject({ pending: false, syncError: 'A hike has that line.' });
		// The hike heard of, the line is its own.
		server.net.hikePullBroken = false;
		await syncNow();
		expect(get(ownRoutes)).toEqual([]);
		expect(get(hikes).get('h9')).toMatchObject({ line: { fileId: r.id } });
		expect(points(r.id)!.segments).toEqual(climb.segments);
	});
});

describe('the figures of a route', () => {
	const whole = syntheticWalk();
	const thin = <T,>(all: T[][]) => all.map((s) => s.filter((_, i) => i % 5 === 0 || i === s.length - 1));
	const ground = thin(whole.ground);
	/** A walk with the map's heights in its points, as an import with none gets them. */
	const walk: ParsedTrack = { name: 'Plan', marks: [], segments: thin(whole.segments).map((s, i) => s.map((p, k): typeof p => [p[0], p[1], ground[i][k], p[3]])) };
	const flat = (m: number) => {
		const v = (m + 10000) * 10;
		return async (): Promise<DemTile> => ({ size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) });
	};
	const near = (got: number, want: number) => expect(Math.abs(got - want) / want).toBeLessThan(0.03);
	/** On both, with the figures an older build gave it. */
	async function old() {
		await signInAs('a');
		const [r] = await addRoutes([walk]);
		await applyRoute(r.id, (c) => ({ ...c!, heightsFrom: 'map', terrain: 1, distanceM: 6305, ascentM: 19452 }));
		return r;
	}

	it('an older build measured are put right once, on the account too, with one repair', async () => {
		const r = await old();
		await syncNow();
		const now = route(r.id)!;
		near(now.distanceM, whole.truth.distanceM);
		near(now.ascentM!, whole.truth.ascentM);
		expect(now).toMatchObject({ pending: false, updatedAt: r.updatedAt, measuredOn: 103 });
		expect(server.routePuts.map((p) => p.body.terrain)).toEqual([0, 103]);
		expect(server.route(r.id)).toMatchObject({ distanceM: now.distanceM, ascentM: now.ascentM, terrain: 103 });
		expect(sent().filter((l) => l.startsWith('r2put'))).toHaveLength(1);
		await syncNow();
		await syncNow();
		expect(server.routePuts).toHaveLength(2);
	});

	it('that the account will not have are not sent again while it has that copy, after a restart either', async () => {
		const r = await old();
		await syncNow();
		const good = route(r.id)!;
		const worse = { ...server.route(r.id)!, distanceM: 6305, ascentM: 19452, terrain: null };
		const give = (route: typeof worse) => server.routes.set(r.id, { owner: 'user-a', route });
		server.routePuts.length = 0;
		server.net.figuresStay = true;
		// A copy without them comes, and what is sent for it changes nothing there.
		for (let i = 1; i <= 4; i++) {
			give({ ...worse, revision: 50 + i });
			await tracks.resetTracksForTests();
			await syncNow();
			expect(route(r.id)).toMatchObject({ distanceM: good.distanceM, ascentM: good.ascentM, measuredOn: 103 });
		}
		expect(server.routePuts).toHaveLength(1);
		// Another copy: worth another try.
		server.net.figuresStay = false;
		give({ ...worse, updatedAt: '2026-12-22T09:00:00Z', revision: 70 });
		await syncNow();
		expect(server.routePuts).toHaveLength(2);
		expect(server.route(r.id)).toMatchObject({ terrain: 103, updatedAt: '2026-12-22T09:00:00Z' });
	});

	it('are taken from the account only where they were measured better', async () => {
		const r = await old();
		map.published = false;
		await syncNow();
		theirs(r.id, { ascentM: 700, terrain: 203, name: 'Theirs' });
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Theirs', ascentM: 700, measuredOn: 203, pending: false });
		// A phone that says nothing of the map renames it, with figures of its own.
		theirs(r.id, { ascentM: 300, terrain: null, name: 'Again', updatedAt: '2026-12-22T09:00:00.000Z' });
		await syncNow();
		expect(route(r.id)).toMatchObject({ name: 'Again', ascentM: 700, measuredOn: 203 });
		await syncNow();
		expect(server.route(r.id)).toMatchObject({ name: 'Again', ascentM: 700, terrain: 203, updatedAt: '2026-12-22T09:00:00Z' });
	});

	it("heights an older phone read while a newer map's went to the account give way to them", async () => {
		const r = await old();
		map.published = false;
		await syncNow();
		theirs(r.id, { ascentM: 700, terrain: 203 });
		await applyRoute(r.id, (c) => ({ ...c!, pending: true, uploaded: false, nextTryAt: Date.now() + 60_000 }));
		await syncNow();
		expect(route(r.id)).toMatchObject({ ascentM: 700, measuredOn: 203, pending: false, uploaded: true });
	});

	it('are read again once from terrain put right since, and the file goes up with its new heights', async () => {
		const r = await old();
		await syncNow();
		Object.assign(map, { edition: 2, read: flat(700) });
		await syncNow();
		expect(route(r.id)).toMatchObject({ ascentM: 0, terrain: 2, measuredOn: 203, pending: false, uploaded: true, updatedAt: r.updatedAt });
		expect(server.route(r.id)).toMatchObject({ ascentM: 0, terrain: 203 });
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', r.id))!)).segments[0][0][2]).toBe(700);
		const n = server.routePuts.length;
		await syncNow();
		expect(server.routePuts).toHaveLength(n);
	});

	it("the file says its heights are the map's, and which map's, to the next device", async () => {
		await signInAs('a');
		const [r] = await addRoutes([{ ...climb, segments: climb.segments.map((s) => s.map((p): typeof p => [p[0], p[1], null, p[3]])) }]);
		map.edition = 2;
		await tracks.giveHeights(r.id, Object.assign(flat(700), { edition: 2, published: true }));
		await syncNow();
		await forget(r.id);
		await syncNow();
		expect(route(r.id)).toMatchObject({ heightsFrom: 'map', terrain: 2, measuredOn: 203, pending: false });
		expect(points(r.id)!.segments[0][0][2]).toBe(700);
	});

	it("map heights in old points this phone did not know were the map's are made sound once it is told", async () => {
		const r = await synced({ ...walk, segments: walk.segments.map((s) => s.map((p, k): typeof p => (k === 9 ? [p[0], p[1], 4100, p[3]] : p))) });
		map.published = false;
		theirs(r.id, { terrain: 103 });
		await syncNow();
		expect(route(r.id)).toMatchObject({ heightsFrom: 'map', measuredOn: 103 });
		expect(Math.max(...points(r.id)!.segments.flat().map((p) => p[2]!))).toBeLessThan(3500);
	});
});
