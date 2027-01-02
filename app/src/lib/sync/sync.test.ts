import { render, screen } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { requeueRefused, syncNow, startSync as realStartSync, syncState } from './sync';
import { BASE, fakeAccount, LINE_TAKEN, memoryStorage, QUOTA_FULL, type FakeAccount, type HikeWrite, type ServerHike } from './fake-account';
import * as photos from '$lib/photos/store';
import * as visits from '$lib/visits/store';
import { trackOf } from '$lib/library/fixtures';
import { pointsHere, putPoints } from '$lib/library/points';
import { addRoutes, ownRouteRecords, walkedRoute } from '$lib/library/routes';
import { clearLibrary, walkOf } from '$lib/library/seed-fixtures';
import { configureSession, signIn, signOut } from '$lib/account/session';
import {
	applyServerHike, deleteHike, hikes, hydrate, journalLoaded, journalUnreadable, visibleHikes, replaceAll, logHike, updateHike, removeLine, setHikeVisible, setReview, setSummary, setClockForTests
} from '$lib/journal/store';
import { getAllPoints, getMeta, setMeta, getOutboxFor, resetDbForTests } from '$lib/journal/db';
import { fileReport, answerReport, pendingOutbox, hydrateOutbox } from '$lib/reports/outbox';
import { serialize, parse, exportableHikes, importFile } from '$lib/journal/io';
import { decodeTrackFile, encodeTrackFile } from '$lib/tracks/file';
import type { ParsedTrack, TrackPt } from '$lib/tracks/gpx';
import { exportAll } from '$lib/journal/export-all';
import { measure, newLine } from '$lib/tracks/measure';
import { giveHeights, loadTracks, resetTracksForTests, trackRecords, type WholeLine } from '$lib/tracks/store';
import type { Hike, PartEnds } from '$lib/data/types';
import { walkedFigures, type HikeSummary, type MeasuredSummary } from '$lib/hike/summary';
import { movePart } from '$lib/hike/move-part';
import { NOTHING_IN_BOTH } from './hike-line';
import { makeSummary, trackOf as lineOf } from '$lib/hike/summary-view';
import { startPremium } from '$lib/premium/entitlement';
import { keptSummary } from '$lib/library/figures';
import HikeLog from '$lib/components/HikeLog.svelte';

const local = (id: string, over: Partial<Hike> = {}): Hike =>
	walkOf({ id, routeId: 'r1', title: '', date: '2026-07-21', notes: '', updatedAt: '2026-11-18T10:00:00.000Z', pending: true, ...over });
/** A hike as a phone sends it; without a line it has no figures. */
const write = (over: Partial<HikeWrite> = {}): HikeWrite => ({
	routeId: 'r1', title: '', description: '', hideEnds: false, date: '2026-07-21', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
	startedAt: null, finishedAt: null, updatedAt: '2026-11-18T10:00:00.000Z', deleted: false, plan: null, review: null, shareConfirmed: false, ...over
});
const climbing: ParsedTrack = { name: 'Plan', marks: [], segments: [[[19.3, -33.4, 100, null], [19.3, -33.401, 150, null]]] };
const UNREADABLE = "The hikes here couldn't be read. Close Spoorsny and open it again.";
const NO_FIGURES = { distanceM: null, ascentM: null, movingS: null, figuresMark: null };

const teardowns: (() => void)[] = [];
function startSync(): () => void {
	const stop = realStartSync();
	teardowns.push(stop);
	return stop;
}

let online = true;
let tick = 0;
let server: FakeAccount;
/** What was sent, without what was asked for. */
const sent = () => server.log.filter((l) => !l.endsWith(':get'));
const hike = (id: string) => get(hikes).get(id)!;

async function signInAs(key: 'a' | 'b') {
	await signIn(`${key}@example.com`, 'a-long-password');
}

beforeEach(async () => {
	online = true;
	Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
	tick = 0;
	// Each call is a second later, so "edited since the request was built" is observable.
	setClockForTests(() => new Date(Date.parse('2026-11-18T12:00:00.000Z') + 1000 * tick++).toISOString());
	// A clean database (and outbox) for every test.
	await resetDbForTests();
	await new Promise<void>((resolve, reject) => {
		const req = indexedDB.deleteDatabase('kaapspoor');
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
	await hydrateOutbox();
	await resetTracksForTests();
	await clearLibrary();
	await setMeta('syncCursor:user-a', 0);
	await setMeta('syncCursor:user-b', 0);
	server = fakeAccount();
	vi.stubGlobal('fetch', server.fetch);
	configureSession({ storage: memoryStorage(), fetch: server.fetch, baseUrl: BASE });
});

afterEach(async () => {
	for (const stop of teardowns.splice(0)) stop();
	await syncNow();
	expect(server.oldCalls).toEqual([]);
	setClockForTests(null);
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('sync engine', () => {
	it('pushes pending hikes and clears pending', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { notes: 'windy', syncError: undefined })], routeNotes: [] });
		await syncNow();
		expect(server.hikePuts).toHaveLength(1);
		// The body is HikeWrite only: no owner, pending or syncError.
		expect(server.hikePuts[0].body).toEqual({ ...write({ notes: 'windy' }), ...NO_FIGURES, knowsNoLine: true });
		const h = get(hikes).get('h1')!;
		expect(h).toMatchObject({ pending: false, owner: 'user-a', notes: 'windy' });
		expect(h).not.toHaveProperty('revision');
		expect(h).not.toHaveProperty('syncError');
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0 });
		expect(get(syncState).lastSyncedAt).not.toBeNull();
	});

	it('nothing is sent or asked for while the hikes here could not be read, and the run says so', async () => {
		await signInAs('a');
		journalUnreadable.set(true);
		try {
			await syncNow();
			expect(server.log).toEqual([]);
			expect(get(syncState)).toMatchObject({ status: 'error', message: UNREADABLE });
		} finally {
			journalUnreadable.set(false);
		}
		await syncNow();
		expect(get(syncState)).toMatchObject({ status: 'idle', message: null });
	});

	it('sync round-trips a hike with no route', async () => {
		await signInAs('a');
		const fields = { routeId: null, title: 'Kloof walk', description: 'Up the stream', hideEnds: true };
		await replaceAll({ hikes: [local('h1', fields)], routeNotes: [] });
		await syncNow();
		expect(server.hikePuts[0].body).toEqual({ ...write(fields), ...NO_FIGURES, knowsNoLine: true });
		expect(get(hikes).get('h1')).toMatchObject({ ...fields, pending: false, owner: 'user-a' });
		// And back from the server onto a phone that never had it.
		server.putHike('user-a', 'h2', write({ ...fields, title: 'Second', updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(get(hikes).get('h2')).toMatchObject({ ...fields, title: 'Second', pending: false });
	});

	it('that the route leads goes to the account and comes back, and is left out while this phone has not been told', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', {})], routeNotes: [] });
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).not.toHaveProperty('routeFirst');
		await updateHike('h1', { routeFirst: true });
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).toMatchObject({ routeFirst: true });
		expect(get(hikes).get('h1')).toMatchObject({ routeFirst: true, pending: false });
		await updateHike('h1', { routeFirst: false });
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).toMatchObject({ routeFirst: false });
		server.putHike('user-a', 'h2', write({ routeFirst: true }));
		await syncNow();
		expect(get(hikes).get('h2')).toMatchObject({ routeFirst: true });
	});

	it('an old copy sent before the pull does not show ends hidden on another phone, and is put right by the answer', async () => {
		await signInAs('a');
		server.putHike('user-a', 'h1', write({ hideEnds: true, updatedAt: '2026-11-18T11:00:00.000Z' }));
		await replaceAll({ hikes: [local('h1', { hideEnds: false, owner: 'user-a', pending: false })], routeNotes: [] });
		await updateHike('h1', { notes: 'edited here' });
		await syncNow();
		expect(server.hikePuts[0].body).toMatchObject({ notes: 'edited here', hideEnds: false });
		expect(server.hikePuts[0].body.showEndsChosen).toBeUndefined();
		expect(server.hike('h1')!).toMatchObject({ notes: 'edited here', hideEnds: true });
		expect(get(hikes).get('h1')).toMatchObject({ notes: 'edited here', hideEnds: true, pending: false });
	});

	describe('ends hidden here with no signal, while another phone changed the hike later', () => {
		const at = (hhmm: string) => `2026-11-18T${hhmm}:00.000Z`;
		beforeEach(async () => {
			await signInAs('a');
			server.putHike('user-a', 'h1', write({ updatedAt: at('09:00') }));
			await syncNow();
			server.net.down = true;
			setClockForTests(() => at('10:00'));
			await updateHike('h1', { hideEnds: true });
			await syncNow();
			server.putHike('user-a', 'h1', write({ notes: 'from the other phone', updatedAt: at('10:05') }));
		});
		afterEach(() => setClockForTests(null));
		const settled = () => {
			expect(server.hike('h1')!).toMatchObject({ notes: 'from the other phone', hideEnds: true });
			expect(get(hikes).get('h1')).toMatchObject({ notes: 'from the other phone', hideEnds: true, pending: false });
			expect(get(hikes).get('h1')).not.toHaveProperty('hideEndsChosen');
		};

		it('are hidden all the same, on the newer copy, as a new change', async () => {
			expect(serialize({ hikes: [get(hikes).get('h1')!], routeNotes: [] })).not.toContain('hideEndsChosen');
			server.net.down = false;
			setClockForTests(() => at('10:10'));
			await syncNow();
			settled();
			expect(server.hikePuts.map((p) => [p.body.hideEnds, p.body.updatedAt])).toEqual([[true, at('10:00')], [true, at('10:10')]]);
			expect(server.hikePuts[1].body).not.toHaveProperty('hideEndsChosen');
			await syncNow();
			expect(server.hikePuts).toHaveLength(2);
		});

		it('are hidden by a phone whose clock is behind', async () => {
			server.net.down = false;
			setClockForTests(() => at('10:01'));
			await syncNow();
			settled();
		});

		it('are hidden when the newer copy comes with what the account sends, not as an answer', async () => {
			// Refused once, it waits for the next edit, and the pull brings the other phone's copy.
			server.refuse.add('h1');
			server.net.down = false;
			setClockForTests(() => at('10:10'));
			await syncNow();
			expect(get(hikes).get('h1')).toMatchObject({ hideEnds: true });
			server.refuse.clear();
			await updateHike('h1', { notes: 'from the other phone' });
			await syncNow();
			settled();
		});

		it('are shown if the hiker turned that off again before it was sent', async () => {
			await updateHike('h1', { hideEnds: false, showEndsChosen: true });
			server.net.down = false;
			setClockForTests(() => at('10:10'));
			await syncNow();
			expect(server.hike('h1')!.hideEnds).toBe(false);
			expect(get(hikes).get('h1')).toMatchObject({ hideEnds: false, pending: false });
		});
	});

	it('ends the hiker chose to show are shown, and the choice is sent once', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { hideEnds: true })], routeNotes: [] });
		await syncNow();
		await updateHike('h1', { hideEnds: false, showEndsChosen: true });
		// Kept through another change before it is sent, and never in an export.
		await updateHike('h1', { notes: 'n' });
		expect(serialize({ hikes: [get(hikes).get('h1')!], routeNotes: [] })).not.toContain('showEndsChosen');
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).toMatchObject({ hideEnds: false, showEndsChosen: true });
		expect(get(hikes).get('h1')).toMatchObject({ hideEnds: false, pending: false });
		expect(get(hikes).get('h1')).not.toHaveProperty('showEndsChosen');
		await updateHike('h1', { notes: 'later' });
		await syncNow();
		expect(server.hikePuts.at(-1)!.body.showEndsChosen).toBeUndefined();
	});

	it('that the hiker chose who sees a hike logged by hand goes to the account and comes back', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { visibility: 'FRIENDS', shareConfirmed: true })], routeNotes: [] });
		await syncNow();
		expect(server.hikePuts[0].body.shareConfirmed).toBe(true);
		expect(get(hikes).get('h1')).toMatchObject({ visibility: 'FRIENDS', shareConfirmed: true, pending: false });
	});

	it('notesVisibility is always sent as PRIVATE', async () => {
		await signInAs('a');
		// An old export may still carry a shared-notes choice.
		await replaceAll({ hikes: [local('h1', { notesVisibility: 'PUBLIC' })], routeNotes: [] });
		await syncNow();
		expect(server.hikePuts[0].body.notesVisibility).toBe('PRIVATE');
	});

	it('offline: logging a hike keeps it, status offline, uploads on online event', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		const stop = startSync();
		render(HikeLog, { routeId: 'r1' });
		await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'on the ridge' });
		await syncNow();
		expect(server.hikePuts).toHaveLength(0);
		expect(get(syncState)).toMatchObject({ status: 'offline', pendingCount: 1 });
		expect(await screen.findByText('Will send when you have signal')).toBeTruthy();
		expect(get(visibleHikes)[0].notes).toBe('on the ridge');

		online = true;
		server.net.down = false;
		window.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(get(visibleHikes)[0].pending).toBe(false));
		expect(server.hikePuts).toHaveLength(1);
		expect(screen.queryByText('Will send when you have signal')).toBeNull();
		stop();
	});

	it('a review written signed out uploads on sign-in', async () => {
		await replaceAll({ hikes: [local('h1', { date: '2026-07-21' })], routeNotes: [] });
		const stop = startSync();
		await setReview('h1', { enjoyment: 4, water: 'RELIABLE' });
		await signInAs('a');
		await vi.waitFor(() => expect(server.hikePuts).toHaveLength(1), { timeout: 5000 });
		expect(server.hikePuts[0].body.review).toEqual({ enjoyment: 4, water: 'RELIABLE' });
		stop();
	});

	it("a pulled hike's review is stored without null fields", async () => {
		await signInAs('a');
		const row = server.putHike('user-a', 'p1', write({ updatedAt: '2026-11-18T10:00:00.000Z' }));
		row.review = { enjoyment: 3, water: null, note: null } as unknown as ServerHike['review'];
		await syncNow();
		const h = get(hikes).get('p1')!;
		expect(h.review).toEqual({ enjoyment: 3 });
		expect(Object.keys(h.review!)).toEqual(['enjoyment']);
	});

	it('a review written offline shows pending and sends when online fires', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { date: '2026-07-21', pending: false, owner: 'user-a' })], routeNotes: [] });
		online = false;
		server.net.down = true;
		const stop = startSync();
		await setReview('h1', { safety: 'MOSTLY' });
		await syncNow();
		expect(get(hikes).get('h1')!.pending).toBe(true);
		expect(get(syncState)).toMatchObject({ pendingCount: 1 });
		online = true;
		server.net.down = false;
		window.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(get(hikes).get('h1')!.pending).toBe(false));
		expect(server.hikePuts.at(-1)!.body.review).toEqual({ safety: 'MOSTLY' });
		stop();
	});

	it('network error mid-run stops and reports offline', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1')], routeNotes: [] });
		server.net.down = true;
		await syncNow();
		expect(get(syncState).status).toBe('offline');
		expect(get(hikes).get('h1')!.pending).toBe(true);
	});

	it('server newer wins on pull; local pending newer is kept and pushed', async () => {
		await signInAs('a');
		server.putHike('user-a', 'old', write({ notes: 'from phone 2', updatedAt: '2026-11-18T11:00:00.000Z' }));
		server.putHike('user-a', 'mine', write({ notes: 'server copy', updatedAt: '2026-11-18T11:00:00.000Z' }));
		await replaceAll({
			hikes: [
				local('old', { notes: 'stale', owner: 'user-a', pending: false, updatedAt: '2026-11-18T10:00:00.000Z' }),
				local('mine', { notes: 'my edit', owner: 'user-a', pending: true, updatedAt: '2026-11-18T11:30:00.000Z' })
			],
			routeNotes: []
		});
		await syncNow();
		expect(get(hikes).get('old')).toMatchObject({ notes: 'from phone 2', pending: false });
		expect(get(hikes).get('mine')).toMatchObject({ notes: 'my edit', pending: false });
		expect(server.hike('mine')!.notes).toBe('my edit');
	});

	it('pull compares instants, not strings: a pending local edit 0.5 s newer is kept', async () => {
		await signInAs('a');
		// The server copy is exactly 13:00:05 and arrives as "…:05Z"; as strings it would sort after "…:05.500Z".
		server.putHike('user-a', 'h1', write({ notes: 'other phone', updatedAt: '2026-11-18T13:00:05.000Z' }));
		await replaceAll({
			hikes: [
				local('h0'),
				local('h1', { owner: 'user-a', pending: false, notes: 'old', updatedAt: '2026-11-18T12:00:00.000Z' })
			],
			routeNotes: []
		});
		const open = server.hold();
		const run = syncNow();
		await vi.waitFor(() => expect(server.held.count).toBe(1)); // h0's PUT is in flight
		setClockForTests(() => '2026-11-18T13:00:05.500Z');
		await updateHike('h1', { notes: 'my edit' }); // pending at pull time, half a second newer
		open();
		await run;
		expect(get(hikes).get('h1')).toMatchObject({ notes: 'my edit', pending: true });
		await syncNow();
		expect(server.hike('h1')!.notes).toBe('my edit');
	});

	it('a pulled hike is stored with canonical instants', async () => {
		await signInAs('a');
		server.putHike('user-a', 'h1', write({
			updatedAt: '2026-11-18T13:00:05.000Z', startedAt: '2026-11-18T08:00:00.000Z', finishedAt: '2026-11-18T12:00:00.000Z'
		}));
		expect(server.hike('h1')!.updatedAt).toBe('2026-11-18T13:00:05Z');
		await syncNow();
		expect(get(hikes).get('h1')).toMatchObject({
			updatedAt: '2026-11-18T13:00:05.000Z', startedAt: '2026-11-18T08:00:00.000Z', finishedAt: '2026-11-18T12:00:00.000Z'
		});
	});

	it('pull pages with hasMore and stores the cursor per user', async () => {
		server.setPageSize(2);
		for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) server.putHike('user-a', id, write({ notes: id }));
		server.putHike('user-b', 'q1', write({ notes: 'q1' }));
		await signInAs('a');
		await syncNow();
		expect(server.hikeGets.map((g) => g.since)).toEqual([0, 2, 4]);
		expect(await getMeta('syncCursor:user-a')).toBe(5);
		expect([...get(hikes).keys()].sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);

		await syncNow();
		expect(server.hikeGets.at(-1)).toEqual({ user: 'user-a', since: 5 });

		await signOut();
		await signInAs('b');
		await syncNow();
		expect(server.hikeGets.at(-1)).toEqual({ user: 'user-b', since: 0 });
		expect(await getMeta('syncCursor:user-b')).toBe(6);
		expect(await getMeta('syncCursor:user-a')).toBe(5);
	});

	it('tombstone from server hides the hike locally', async () => {
		await signInAs('a');
		server.putHike('user-a', 'gone', write({ deleted: true, notes: '', updatedAt: '2026-11-18T09:00:00.000Z' }));
		server.putHike('user-a', 'gone2', write({ deleted: true, notes: '', updatedAt: '2026-11-18T09:00:00.000Z' }));
		await replaceAll({
			hikes: [
				local('gone', { owner: 'user-a', pending: false }),
				// A newer local edit cannot resurrect a deleted hike: the PUT answers with the tombstone.
				local('gone2', { owner: 'user-a', pending: true, notes: 'edited', updatedAt: '2026-11-18T11:00:00.000Z' })
			],
			routeNotes: []
		});
		await syncNow();
		expect(get(hikes).get('gone')!.deleted).toBe(true);
		expect(get(hikes).get('gone2')).toMatchObject({ deleted: true, pending: false });
		expect(get(visibleHikes)).toHaveLength(0);
	});

	it('400 sets syncError and stops retrying until edited', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { routeId: 'bad', notes: 'keep me' })], routeNotes: [] });
		await syncNow();
		expect(get(hikes).get('h1')).toMatchObject({ pending: false, syncError: 'That route does not exist.', notes: 'keep me' });
		expect(get(syncState).pendingCount).toBe(0);
		await syncNow();
		expect(server.hikePuts).toHaveLength(1);
		await updateHike('h1', { notes: 'edited' });
		expect(get(hikes).get('h1')!.syncError).toBeUndefined();
		await syncNow();
		expect(server.hikePuts).toHaveLength(2);
	});

	it.each([500, 429, 413])('a hike the server answers %s waits; the other hikes and all the rest still go, and the run ends in error', async (code) => {
		await signInAs('a');
		vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-18T13:00:00Z'));
		server.putHike('user-a', 'theirs', write({ title: 'From elsewhere' }));
		await replaceAll({ hikes: [local('bad'), local('good')], routeNotes: [] });
		const [route] = await addRoutes([climbing]);
		server.fail.add('bad');
		server.net.failWith = code;
		await syncNow();
		expect(hike('bad')).toMatchObject({ pending: true, attempts: 1, nextTryAt: Date.now() + 30_000 });
		expect(hike('bad')).not.toHaveProperty('syncError');
		expect(hike('good').pending).toBe(false);
		expect(hike('theirs').title).toBe('From elsewhere');
		expect(server.route(route.id)).toBeDefined();
		expect(server.log).toEqual(expect.arrayContaining(['visits:get', 'photos:get']));
		expect(get(syncState)).toMatchObject({ status: 'error', pendingCount: 1, errorCount: 0 });
		// Nothing of the wait leaves this phone.
		expect(serialize({ hikes: [hike('bad')], routeNotes: [] })).not.toMatch(/nextTryAt|attempts/);
		// Not asked again before its time, and what else there is goes on.
		const puts = () => server.hikePuts.filter((p) => p.id === 'bad').length;
		await syncNow();
		expect([puts(), get(syncState).status]).toEqual([1, 'idle']);
		vi.mocked(Date.now).mockReturnValue(Date.now() + 31_000);
		await syncNow();
		expect(puts()).toBe(2);
		expect(hike('bad')).toMatchObject({ attempts: 2, nextTryAt: Date.now() + 60_000 });
		// The hiker's own change is sent at once.
		server.fail.clear();
		await updateHike('bad', { notes: 'again' });
		await syncNow();
		expect(server.hike('bad')).toMatchObject({ notes: 'again' });
		expect(hike('bad')).toMatchObject({ pending: false });
		expect(hike('bad')).not.toHaveProperty('attempts');
		expect(hike('bad')).not.toHaveProperty('nextTryAt');
	});

	it('edit during an in-flight push stays pending', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { notes: 'first' })], routeNotes: [] });
		const open = server.hold();
		const run = syncNow();
		await vi.waitFor(() => expect(server.held.count).toBe(1)); // the PUT is in flight
		await updateHike('h1', { notes: 'second' });
		open();
		await run;
		// The server's answer is for "first"; the newer "second" stays and is now owned by A.
		expect(get(hikes).get('h1')).toMatchObject({ notes: 'second', pending: true, owner: 'user-a' });
		await syncNow();
		expect(server.hikePuts.map((p) => p.body.notes)).toEqual(['first', 'second']);
		expect(get(hikes).get('h1')).toMatchObject({ notes: 'second', pending: false });
	});

	it('shared phone', async () => {
		await signInAs('a');
		await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'h1 by A' });
		await syncNow();
		const h1 = get(visibleHikes)[0];
		expect(h1.owner).toBe('user-a');

		await signOut();
		const h2 = await logHike({ routeId: 'r2', date: '2026-07-22', notes: 'h2 unowned' });
		await signInAs('b');
		await syncNow();
		expect(server.hikePuts.filter((p) => p.user === 'user-b').map((p) => p.id)).toEqual([h2.id]);
		expect(get(visibleHikes).map((h) => h.id)).toEqual([h2.id]);
		expect(get(hikes).get(h1.id)!.owner).toBe('user-a');
	});

	it('sign-out during an in-flight PUT still records the owner, so B never sees the hike', async () => {
		await signInAs('a');
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'by A' });
		const open = server.hold();
		const run = syncNow();
		await vi.waitFor(() => expect(server.held.count).toBe(1));
		await signOut();
		open();
		await run;
		expect(server.hikes.get(h.id)!.owner).toBe('user-a');
		expect(get(hikes).get(h.id)).toMatchObject({ owner: 'user-a', pending: false });
		await signInAs('b');
		await syncNow();
		expect(get(visibleHikes).map((x) => x.id)).not.toContain(h.id);
		expect(server.hikePuts.filter((p) => p.user === 'user-b')).toHaveLength(0);
	});

	it('a hike logged signed in but not yet sent stays with that account, never the next', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'offline by A' });
		await syncNow();
		expect(server.hikePuts).toHaveLength(0);
		online = true;
		server.net.down = false;
		await signOut();
		await signInAs('b');
		await syncNow();
		expect(get(visibleHikes).map((x) => x.id)).not.toContain(h.id);
		expect(server.hikePuts.filter((p) => p.user === 'user-b')).toHaveLength(0);
		expect(get(hikes).get(h.id)).toMatchObject({ owner: 'user-a', pending: true });
	});

	it('a pulled plan with null legs is stored without them and survives export then import', async () => {
		await signInAs('a');
		server.putHike('user-a', 'p1', write({ plan: { main: 'r1/main/main', reversed: true } }));
		expect(server.hike('p1')!.plan).toEqual({ approach: null, main: 'r1/main/main', exit: null, reversed: true });
		await syncNow();
		const pulled = get(hikes).get('p1')!;
		expect(pulled.plan).toEqual({ main: 'r1/main/main', reversed: true });
		const file = serialize({ hikes: exportableHikes([...get(hikes).values()], 'user-a'), routeNotes: [] });
		const back = parse(file);
		expect(back.hikes).toHaveLength(1);
		expect(back.hikes[0].plan).toEqual({ main: 'r1/main/main', reversed: true });
	});

	it('sign-in retries a refused hike once, so a server-side fix heals it without an edit', async () => {
		await replaceAll({
			hikes: [local('h1', { owner: 'user-a', pending: false, syncError: 'That route does not exist.' })],
			routeNotes: []
		});
		const stop = startSync();
		await signInAs('a');
		await vi.waitFor(() => expect(get(hikes).get('h1')!.pending).toBe(false));
		await syncNow();
		expect(server.hikePuts.map((p) => p.id)).toEqual(['h1']);
		expect(get(hikes).get('h1')).not.toHaveProperty('syncError');
		expect(get(syncState)).toMatchObject({ pendingCount: 0, errorCount: 0 });
		await syncNow();
		expect(server.hikePuts).toHaveLength(1);
		stop();
	});

	it('a retried hike the server still refuses keeps its error and is not retried again', async () => {
		await replaceAll({
			hikes: [local('h1', { routeId: 'bad', owner: 'user-a', pending: false, syncError: 'old reason' })],
			routeNotes: []
		});
		const stop = startSync();
		await signInAs('a');
		expect(get(hikes).get('h1')).toMatchObject({ pending: true, syncError: 'old reason' });
		expect(get(syncState)).toMatchObject({ pendingCount: 0, errorCount: 1 });
		await vi.waitFor(() => expect(get(hikes).get('h1')!.pending).toBe(false));
		await syncNow();
		expect(get(hikes).get('h1')!.syncError).toBe('That route does not exist.');
		await syncNow();
		expect(server.hikePuts).toHaveLength(1);
		stop();
	});

	it("sync state is per user: B never sees A's last-synced time or status", async () => {
		await signInAs('a');
		await syncNow();
		expect(get(syncState).lastSyncedAt).not.toBeNull();
		server.net.down = true;
		await replaceAll({ hikes: [local('h1')], routeNotes: [] });
		await syncNow();
		expect(get(syncState).status).toBe('offline');
		server.net.down = false;
		await signOut();
		await signInAs('b');
		expect(get(syncState)).toMatchObject({ status: 'idle', lastSyncedAt: null });
	});

	it('a pending hike of another user is never pushed', async () => {
		await replaceAll({ hikes: [local('theirs', { owner: 'user-a', pending: true })], routeNotes: [] });
		await signInAs('b');
		await syncNow();
		expect(server.hikePuts).toHaveLength(0);
		expect(get(syncState).pendingCount).toBe(0);
	});

	it('concurrent triggers run one sync then one follow-up', async () => {
		await signInAs('a');
		const open = server.hold();
		const first = syncNow();
		const others = [syncNow(), syncNow(), syncNow()];
		open();
		await Promise.all([first, ...others]);
		expect(server.hikeGets).toHaveLength(2);
	});

	it('signed out: no requests, status off', async () => {
		await replaceAll({ hikes: [local('h1')], routeNotes: [] });
		const stop = startSync();
		await syncNow();
		window.dispatchEvent(new Event('online'));
		await syncNow();
		expect(server.hikePuts).toHaveLength(0);
		expect(server.hikeGets).toHaveLength(0);
		expect(get(syncState).status).toBe('off');
		stop();
	});

	it('signing in starts a sync', async () => {
		await replaceAll({ hikes: [local('h1')], routeNotes: [] });
		const stop = startSync();
		await signInAs('a');
		await vi.waitFor(() => expect(server.hikePuts).toHaveLength(1));
		await syncNow();
		stop();
	});

	it('Premium coming on starts a sync, for the photos a free limit held', async () => {
		await signInAs('a');
		const stop = startSync();
		await syncNow();
		const before = server.hikeGets.length;
		const answer = { premium: true, until: null, asOf: new Date().toISOString(), limits: { photosPerHike: 100, photoBytes: 1 } };
		localStorage.setItem('spoorsny.premium:user-a', JSON.stringify({ answer, heardAt: Date.now() }));
		const stopPremium = startPremium();
		await vi.waitFor(() => expect(server.hikeGets.length).toBe(before + 1));
		await syncNow();
		stopPremium();
		localStorage.removeItem('spoorsny.premium:user-a');
		stop();
	});

	it('a local write syncs after a 2 s debounce', async () => {
		await signInAs('a');
		await syncNow();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const stop = startSync();
		await syncNow(); // the sign-in trigger's run
		await logHike({ routeId: 'r1', date: null, notes: 'a' });
		await logHike({ routeId: 'r1', date: null, notes: 'b' });
		await vi.advanceTimersByTimeAsync(1999);
		expect(server.hikePuts).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1);
		await vi.waitFor(() => expect(server.hikePuts).toHaveLength(2));
		await syncNow();
		stop();
	});

	it('an import syncs too', async () => {
		await signInAs('a');
		await syncNow();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const stop = startSync();
		await syncNow();
		await replaceAll({ hikes: [local('imported')], routeNotes: [] });
		await vi.advanceTimersByTimeAsync(2000);
		await vi.waitFor(() => expect(server.hikePuts.map((p) => p.id)).toEqual(['imported']));
		await syncNow();
		stop();
	});

	it('visible again triggers a sync', async () => {
		await signInAs('a');
		const stop = startSync();
		await syncNow();
		const before = server.hikeGets.length;
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => expect(server.hikeGets).toHaveLength(before + 1));
		await syncNow();
		stop();
	});

});

describe('photos in a run', () => {
	beforeEach(async () => {
		await photos.resetPhotosForTests();
		await new Promise<void>((resolve, reject) => {
			const req = indexedDB.deleteDatabase('spoorsny-photos');
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error);
		});
	});

	it('runOnce order puts photos after hikes', async () => {
		await signInAs('a');
		await syncNow();
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const p = await photos.addPhoto(h.id, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		server.log.length = 0;
		await syncNow();
		expect(server.log.indexOf(`hike:${h.id}`)).toBeLessThan(server.log.indexOf(`photo-upload:${p.id}`));
		expect(server.log.indexOf(`photo-upload:${p.id}`)).toBeLessThan(server.log.indexOf('photos:get'));
		expect(get(syncState)).toMatchObject({ photoPendingCount: 1, photoErrorCount: 0 });
	});

	it('photo failure still lets hikes sync and ends in error', async () => {
		await signInAs('a');
		server.net.photosBroken = true;
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		await syncNow();
		expect(server.log).toContain(`hike:${h.id}`);
		expect(get(hikes).get(h.id)).toMatchObject({ pending: false });
		expect(get(syncState).status).toBe('error');
	});

	it('a refused photo is tried once more on sign-in', async () => {
		await signInAs('a');
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const p = await photos.addPhoto(h.id, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		await photos.applyServerPhoto(p.id, (c) => c && { ...c, pending: false, syncError: 'No.' });
		expect(get(syncState).photoErrorCount).toBe(1);
		await requeueRefused('user-a');
		expect(get(photos.photoRecords)[0]).toMatchObject({ pending: true, syncError: 'No.' });
	});
});

describe('visits in a run', () => {
	const wipe = (name: string) => new Promise<void>((resolve, reject) => {
		const req = indexedDB.deleteDatabase(name);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
	beforeEach(async () => {
		await photos.resetPhotosForTests();
		await wipe('spoorsny-photos');
		await visits.resetVisitsForTests();
		await wipe('spoorsny-visits');
	});
	const tickPlace = () => visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: '2019', description: '', visibility: 'FRIENDS' });

	it('runOnce order puts visits after hikes and before photos', async () => {
		await signInAs('a');
		await syncNow();
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		const v = await tickPlace();
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const p = await photos.addPhoto({ visitId: v.id }, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		server.log.length = 0;
		await syncNow();
		const at = (entry: string) => server.log.indexOf(entry);
		expect(at(`hike:${h.id}`)).toBeGreaterThanOrEqual(0);
		expect(at(`hike:${h.id}`)).toBeLessThan(at(`visit:${v.id}`));
		expect(at(`visit:${v.id}`)).toBeLessThan(at(`photo-upload:${p.id}`));
		// And the pulls in the same order: visits before photos.
		expect(at('visits:get')).toBeGreaterThan(at(`photo-upload:${p.id}`));
		expect(at('visits:get')).toBeLessThan(at('photos:get'));
		expect(get(visits.visitRecords)[0]).toMatchObject({ pending: false, owner: 'user-a' });
	});

	it('a tick waiting to go up is counted, and one the server refused', async () => {
		await signInAs('a');
		await syncNow();
		expect(get(syncState)).toMatchObject({ visitPendingCount: 0, visitErrorCount: 0 });
		online = false;
		const v = await tickPlace();
		expect(get(syncState)).toMatchObject({ visitPendingCount: 1, visitErrorCount: 0 });
		await visits.applyServerVisit(v.id, (c) => c && { ...c, pending: false, syncError: 'No.' });
		expect(get(syncState)).toMatchObject({ visitPendingCount: 0, visitErrorCount: 1 });
		await requeueRefused('user-a');
		expect(get(visits.visitRecords)[0]).toMatchObject({ pending: true, syncError: 'No.' });
	});

	it('visit failure still lets hikes and photos sync and ends in error', async () => {
		await signInAs('a');
		server.net.visitsBroken = true;
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		const v = await tickPlace();
		await syncNow();
		expect(server.log).toContain(`hike:${h.id}`);
		expect(server.log).toContain('photos:get');
		expect(get(hikes).get(h.id)).toMatchObject({ pending: false });
		expect(get(visits.visitRecords).find((x) => x.id === v.id)).toMatchObject({ pending: true });
		expect(get(syncState).status).toBe('error');
	});

	it('a tick made on this phone starts a sync', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			await signInAs('a');
			const stop = startSync();
			await vi.advanceTimersByTimeAsync(5000);
			server.log.length = 0;
			const v = await tickPlace();
			await vi.advanceTimersByTimeAsync(5000);
			await vi.waitFor(() => expect(server.log).toContain(`visit:${v.id}`));
			stop();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('report outbox', () => {
	it('outbox flushes after hikes, oldest first', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		const hike = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		const first = await fileReport({ routeId: 'r1', category: 'OBSTRUCTION', hikeId: hike.id });
		await answerReport('rep-9', 'STILL_THERE');
		const second = await fileReport({ routeId: 'r1', category: 'WATER', hikeId: hike.id });
		await syncNow();
		expect(sent()).toEqual([]);
		expect(get(pendingOutbox)).toHaveLength(3);
		online = true;
		server.net.down = false;
		await syncNow();
		expect(sent()).toEqual([`hike:${hike.id}`, `report:${first}`, 'confirm:rep-9', `report:${second}`]);
		expect(server.reportPuts[0]).toMatchObject({ user: 'user-a', body: { routeId: 'r1', category: 'OBSTRUCTION', hikeId: hike.id } });
		expect(server.confirms).toEqual([{ user: 'user-a', reportId: 'rep-9', answer: 'STILL_THERE' }]);
		expect(await getOutboxFor('user-a')).toEqual([]);
		expect(get(pendingOutbox)).toEqual([]);
		expect(get(syncState).status).toBe('idle');
	});

	it('a 400 keeps the item with its error and the flush continues', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		const bad = await fileReport({ routeId: 'bad', category: 'FIRE', note: 'keep me' });
		await answerReport('held', 'GONE');
		const good = await fileReport({ routeId: 'r1', category: 'FIRE' });
		online = true;
		server.net.down = false;
		await syncNow();
		expect(sent()).toEqual([`report:${bad}`, 'confirm:held', `report:${good}`]);
		const left = await getOutboxFor('user-a');
		expect(left.map((i) => i.id).sort()).toEqual([bad, 'held:user-a'].sort());
		expect(left.find((i) => i.id === bad)).toMatchObject({ error: 'That route does not exist.', body: { note: 'keep me' } });
		expect(left.find((i) => i.id === 'held:user-a')).toMatchObject({ error: 'No such report.' });
		expect(get(pendingOutbox).every((i) => i.error)).toBe(true);
		// Never retried blindly.
		await syncNow();
		expect(sent()).toHaveLength(3);
	});

	it('a 409 on an answer drops it (the report is no longer active); a 409 on a report keeps it with its reason', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		await answerReport('inactive', 'STILL_THERE');
		const taken = await fileReport({ routeId: 'taken', category: 'FIRE', note: 'keep me' });
		online = true;
		server.net.down = false;
		await syncNow();
		expect(sent()).toEqual(['confirm:inactive', `report:${taken}`]);
		const left = await getOutboxFor('user-a');
		expect(left.map((i) => i.id)).toEqual([taken]);
		expect(left[0]).toMatchObject({ error: 'This report id is already in use.', body: { note: 'keep me' } });
		expect(get(pendingOutbox).map((i) => i.id)).toEqual([taken]);
	});

	it('a network error stops the flush and keeps everything', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		const a = await fileReport({ routeId: 'r1', category: 'FIRE' });
		const b = await fileReport({ routeId: 'r1', category: 'WATER' });
		online = true; // the phone thinks it has signal; the request still fails
		await syncNow();
		expect(get(syncState).status).toBe('offline');
		expect((await getOutboxFor('user-a')).map((i) => i.id).sort()).toEqual([a, b].sort());
		expect((await getOutboxFor('user-a')).every((i) => i.error === undefined)).toBe(true);
		server.net.down = false;
		await syncNow();
		expect(server.reportPuts.map((p) => p.id)).toEqual([a, b]);
	});

	it("A's items are never sent after B signs in", async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		await fileReport({ routeId: 'r1', category: 'OBSTRUCTION', note: 'by A' });
		await answerReport('rep-1', 'GONE');
		await signOut();
		// Signed out: nothing is sent.
		online = true;
		server.net.down = false;
		await syncNow();
		expect(sent()).toEqual([]);
		await signInAs('b');
		expect(get(pendingOutbox)).toEqual([]);
		await syncNow();
		expect(server.reportPuts).toHaveLength(0);
		expect(server.confirms).toHaveLength(0);
		expect(await getOutboxFor('user-a')).toHaveLength(2);
		// A signs back in on this phone: A's items go, as A.
		await signOut();
		await signInAs('a');
		await syncNow();
		expect(server.reportPuts.map((p) => p.user)).toEqual(['user-a']);
		expect(server.confirms.map((p) => p.user)).toEqual(['user-a']);
	});

	it('an answer replaced while in flight stays queued with the new answer', async () => {
		await signInAs('a');
		await answerReport('rep-1', 'STILL_THERE');
		const open = server.hold();
		const run = syncNow();
		await vi.waitFor(() => expect(server.held.count).toBe(1));
		await answerReport('rep-1', 'GONE');
		open();
		await run;
		expect(await getOutboxFor('user-a')).toMatchObject([{ id: 'rep-1:user-a', answer: 'GONE' }]);
		await syncNow();
		expect(server.confirms.map((c) => c.answer)).toEqual(['STILL_THERE', 'GONE']);
		expect(await getOutboxFor('user-a')).toEqual([]);
	});

	it('filing a report triggers a sync at once', async () => {
		await signInAs('a');
		const stop = startSync();
		await syncNow();
		const id = await fileReport({ routeId: 'r1', category: 'FIRE' });
		await vi.waitFor(() => expect(server.reportPuts.map((p) => p.id)).toEqual([id]));
		await syncNow();
		stop();
	});

	it('a report waits behind its refused hike, then sends once the hike is accepted', async () => {
		await signInAs('a');
		const hike = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		server.refuse.add(hike.id);
		const id = await fileReport({ routeId: 'r1', category: 'FIRE', hikeId: hike.id });
		await syncNow();
		expect(get(hikes).get(hike.id)!.syncError).toBe('That route does not exist.');
		expect(server.reportPuts).toHaveLength(0);
		expect(await getOutboxFor('user-a')).toMatchObject([{ id }]);
		expect((await getOutboxFor('user-a'))[0].error).toBeUndefined();
		expect(get(syncState).status).toBe('idle');

		server.refuse.delete(hike.id);
		await updateHike(hike.id, { notes: 'fixed' }); // re-queues the hike
		await syncNow();
		expect(sent().slice(-2)).toEqual([`hike:${hike.id}`, `report:${id}`]);
		expect(await getOutboxFor('user-a')).toEqual([]);
	});

	it('a report waits behind its hike still pending (edited while in flight)', async () => {
		await signInAs('a');
		const hike = await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'first' });
		const id = await fileReport({ routeId: 'r1', category: 'FIRE', hikeId: hike.id });
		const open = server.hold();
		const run = syncNow();
		await vi.waitFor(() => expect(server.held.count).toBe(1));
		await updateHike(hike.id, { notes: 'second' });
		open();
		await run;
		expect(get(hikes).get(hike.id)!.pending).toBe(true);
		expect(server.reportPuts).toHaveLength(0);
		await syncNow();
		expect(server.reportPuts.map((p) => p.id)).toEqual([id]);
	});
});

describe('hike summary', () => {
	const summary: MeasuredSummary = {
		version: 1, planned: null, pace: null, passed: [], shape: [], routeLine: null, profile: null,
		actual: { distanceM: 5120, ascentM: 310, elapsedS: 7200, movingS: 6100, stoppedS: 1100 }
	};
	const kept = { ...summary, actual: { elapsedS: 7200, stoppedS: 1100 } };
	const figures = { distanceM: 5120, ascentM: 310, movingS: 6100 };
	const mine = (over: Partial<Hike> = {}) => local('h1', { owner: 'user-a', pending: false, ...over });

	it('is pushed with its figures apart, and pulled onto a phone that never had it', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [mine()], routeNotes: [] });
		await setSummary('h1', summary);
		await syncNow();
		expect(server.hikePuts[0].body).toMatchObject({ summary: kept, ...figures });
		expect(server.hikePuts[0].body.summary).toEqual(kept);
		expect(hike('h1')).toMatchObject({ summary: kept, ...figures, pending: false });

		await replaceAll({ hikes: [], routeNotes: [] });
		await setMeta('syncCursor:user-a', 0);
		await syncNow();
		expect(hike('h1').summary).toEqual(kept);
		expect(hike('h1')).toMatchObject(figures);
	});

	it('is kept when a pulled hike has none, with its figures', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [mine({ summary: kept, ...figures })], routeNotes: [] });
		server.putHike('user-a', 'h1', write({ notes: 'other phone', updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(hike('h1')).toMatchObject({ notes: 'other phone', summary: kept, ...figures, pending: false });
	});

	it('loses its ends when a pulled hike has them hidden and no summary', async () => {
		await signInAs('a');
		const shown = {
			...kept, shape: [[[18.4, -33.9], [18.41, -33.91]]] as [number, number][][], routeLine: [[18.4, -33.9], [18.42, -33.92]] as [number, number][],
			profile: [{ distanceM: 0, elevationM: 100 }], passed: [{ name: 'Gate', kind: 'gate' as const, at: 1 }]
		};
		await replaceAll({ hikes: [mine({ routeId: null, title: 'Walk', summary: shown as Hike['summary'] })], routeNotes: [] });
		server.putHike('user-a', 'h1', write({ routeId: null, title: 'Walk', hideEnds: true, updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(hike('h1')).toMatchObject({
			hideEnds: true, pending: false,
			summary: { shape: [], profile: null, routeLine: null, passed: [{ name: 'Gate', kind: 'gate', at: null }] }
		});
	});

	it('goes when the pulled hike is deleted', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [mine({ summary: kept })], routeNotes: [] });
		server.putHike('user-a', 'h1', write({ deleted: true, updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(hike('h1').deleted).toBe(true);
		expect(hike('h1')).not.toHaveProperty('summary');
	});
});

// 0.001 deg of latitude is 111.2 m.
const T = Date.parse('2026-11-18T08:00:00.000Z');
const climb: ParsedTrack = {
	name: 'Climb',
	segments: [
		[[19.3, -33.4, 100, T], [19.3, -33.401, 150, T + 60_000], [19.3, -33.402, 140, T + 120_000]],
		[[19.31, -33.41, 140, T + 200_000], [19.31, -33.411, 200, T + 260_000]]
	],
	marks: [{ lon: 19.3, lat: -33.4005, name: 'Spring' }]
};
/** A walk recorded on this phone: its line's file has the hike's own id. */
const record = (over: Partial<Parameters<typeof logHike>[0]> = {}) => {
	const id = crypto.randomUUID();
	return logHike({ id, routeId: null, date: '2026-11-18', notes: '', title: 'Climb', ...over }, newLine(id, climb, 'recorded'));
};
const uploads = () => server.log.filter((l) => l.startsWith('upload:') || l.startsWith('r2put:'));
const later = '2026-11-18T13:00:00.000Z';
/** The hike as the account has it, as another phone sends it back with changes. */
function theirs(id: string, over: Partial<HikeWrite> = {}): HikeWrite {
	const { revision: _, line, mapPictureCurrent: _m, id: _i, ...rest } = server.hike(id)!;
	return { ...rest, updatedAt: later, ...(over.deleted || over.lineRemoved ? {} : { line }), ...over } as HikeWrite;
}
/** A hike with its line that another phone recorded. */
async function fromAnotherPhone(id: string, over: Partial<HikeWrite> = {}, line = trackOf({ id, ...climb })) {
	server.putFile('user-a', id, await encodeTrackFile(line));
	return server.putHike('user-a', id, write({
		routeId: null, title: 'Climb', distanceM: 333.6, ascentM: 110, movingS: 180, startedAt: '2026-11-18T08:00:00Z', finishedAt: '2026-11-18T08:04:20Z',
		line: { fileId: id, source: 'RECORDED', startedAt: '2026-11-18T08:00:00Z', endedAt: '2026-11-18T08:04:20Z', bbox: [19.3, -33.411, 19.31, -33.4], line: [[[19.3, -33.4], [19.3, -33.402]]] },
		...over
	}));
}

describe('the line of a hike', () => {
	beforeEach(async () => { await signInAs('a'); });

	it('the file goes up before the record', async () => {
		const h = await record();
		expect(get(syncState).pendingCount).toBe(1);
		await syncNow();
		expect(sent()).toEqual([`upload:${h.id}`, `r2put:${h.id}`, `hike:${h.id}`]);
		expect(hike(h.id)).toMatchObject({ pending: false, owner: 'user-a', updatedAt: h.updatedAt, visible: true, line: { fileId: h.id, uploaded: true } });
		expect(hike(h.id)).not.toHaveProperty('syncError');
		expect(hike(h.id).line).not.toHaveProperty('untaken');
		expect(server.hike(h.id)).toMatchObject({
			distanceM: h.distanceM, ascentM: h.ascentM, movingS: h.movingS,
			line: { fileId: h.id, source: 'RECORDED', startedAt: '2026-11-18T08:00:00Z', endedAt: '2026-11-18T08:04:20Z', bbox: [19.3, -33.411, 19.31, -33.4],
				line: [[[19.3, -33.4], [19.3, -33.402]], [[19.31, -33.41], [19.31, -33.411]]] }
		});
		expect(await decodeTrackFile(server.objects.get(server.key('user-a', h.id))!)).toEqual({ segments: climb.segments, marks: climb.marks });
		// Nothing left to send, and nothing to fetch.
		await syncNow();
		expect(server.log.filter((l) => !l.endsWith('s:get'))).toHaveLength(3);
	});

	it.each([
		['the address is not confirmed', () => { server.net.verified = false; }, () => { server.net.verified = true; }, undefined, 'unverified'],
		['the file is too large', () => { server.net.maxFile = 10; }, () => { server.net.maxFile = 5_000_000; }, "Say how big the line's file is: at most 5 MB."],
		['the account is full', () => { server.net.quota = 10; }, () => { server.net.quota = 200_000_000; }, QUOTA_FULL],
		['storage fails', () => { server.net.r2Put = 503; }, () => { server.net.r2Put = 200; }, undefined]
	])('a refused upload still sends the hike, without a line, and tries the file later: %s', async (_, breakIt, mendIt, says, held?: string) => {
		const start = Date.now();
		let ahead = 0;
		vi.spyOn(Date, 'now').mockImplementation(() => start + ahead);
		breakIt();
		const h = await record({ notes: 'windy' });
		await syncNow();
		expect(server.hikePuts[0].body).not.toHaveProperty('line');
		expect(server.hike(h.id)).toMatchObject({ notes: 'windy', distanceM: h.distanceM, line: null });
		expect(hike(h.id)).toMatchObject({ pending: false, line: { fileId: h.id, uploaded: false, attempts: 1, nextTryAt: start + 30_000 } });
		expect(hike(h.id).syncError).toBeUndefined();
		expect(hike(h.id).line!.refused).toBe(says);
		expect(hike(h.id).line!.held).toBe(held);
		expect(get(pointsHere).get(h.id)!.segments).toEqual(climb.segments);
		// Never "All synced" while its line is only here.
		expect(get(syncState)).toMatchObject(says ? { errorCount: 1, pendingCount: 0 } : { errorCount: 0, pendingCount: 1 });

		mendIt();
		ahead = 20_000;
		await syncNow();
		expect(server.log.filter((l) => l.startsWith('upload'))).toHaveLength(1);
		breakIt();
		ahead = 31_000;
		await syncNow();
		expect(hike(h.id).line).toMatchObject({ attempts: 2, nextTryAt: start + 31_000 + 60_000 });
		mendIt();
		ahead = 92_000;
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ notes: 'windy', line: { fileId: h.id } });
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
		for (const k of ['attempts', 'nextTryAt', 'refused', 'held', 'untaken']) expect(hike(h.id).line).not.toHaveProperty(k);
		expect(hike(h.id).syncError).toBeUndefined();
		expect(get(syncState)).toMatchObject({ errorCount: 0, pendingCount: 0 });
	});

	it('a walk with no name and no route is saved though its file cannot go up', async () => {
		server.net.verified = false;
		const h = await record({ title: '' });
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: '', line: null });
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: false } });
		expect(hike(h.id).syncError).toBeUndefined();
	});

	it('a line that comes late is given to a hike changed on another phone since', async () => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		server.net.verified = false;
		const h = await record();
		await syncNow();
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Theirs' }));
		server.net.verified = true;
		vi.mocked(Date.now).mockImplementation(() => start + 31_000);
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Theirs', line: { fileId: h.id } });
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', pending: false, line: { fileId: h.id, uploaded: true } });
		expect(get(pointsHere).has(h.id)).toBe(true);
	});

	it('a line that another hike has: the hike goes without it, and says so until it is put right', async () => {
		const start = Date.now();
		let ahead = 0;
		vi.spyOn(Date, 'now').mockImplementation(() => start + ahead);
		await fromAnotherPhone('file');
		server.putHike('user-a', 'other', write({ title: 'Other', line: theirs('file').line, updatedAt: later }));
		await replaceAll({ hikes: [], routeNotes: [] });
		const h = await logHike({ id: 'mine', routeId: null, date: null, notes: 'mine', title: 'Mine' }, newLine('file', climb, 'recorded'));
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ notes: 'mine', line: null });
		expect(hike(h.id)).toMatchObject({ pending: false, line: { fileId: 'file', uploaded: false, refused: LINE_TAKEN } });
		expect(hike(h.id).syncError).toBeUndefined();
		expect(get(syncState).errorCount).toBe(1);
		// Kept through the next sync, and a change of the hiker's still goes.
		await updateHike(h.id, { notes: 'changed' });
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ notes: 'changed', line: null });
		expect(hike(h.id)).toMatchObject({ pending: false, line: { refused: LINE_TAKEN } });
		expect(server.hike('other')!.line!.fileId).toBe('file');
		await deleteHike('other');
		await syncNow();
		ahead = 3 * 60 * 60_000;
		await syncNow();
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
		expect(hike(h.id).syncError).toBeUndefined();
		expect(server.hike(h.id)!.line!.fileId).toBe('file');
	});

	it('a line another hike took after its file went up: the hike is sent again without it at once', async () => {
		await fromAnotherPhone('file');
		server.putHike('user-a', 'other', write({ title: 'Other', line: theirs('file').line, updatedAt: later }));
		await setMeta('syncCursor:user-a', 99);
		const taken = newLine('file', climb, 'recorded');
		await logHike({ id: 'mine', routeId: null, date: null, notes: '', title: 'Mine' }, { ...taken, fields: { ...taken.fields, line: { ...taken.fields.line!, uploaded: true } } });
		await syncNow();
		expect(server.hikePuts.map((p) => !!p.body.line)).toEqual([true, false]);
		expect(server.hike('mine')).toMatchObject({ title: 'Mine', line: null });
		expect(hike('mine')).toMatchObject({ pending: false, line: { uploaded: false, refused: LINE_TAKEN } });
		expect(get(pointsHere).has('file')).toBe(true);
	});

	it('a file that storage lost before the account took the line goes up again, and no point is lost', async () => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		const h = await record();
		server.net.headBroken = true;
		await syncNow();
		expect(server.hike(h.id)!.line).toBeNull();
		expect(hike(h.id)).toMatchObject({ pending: false, line: { fileId: h.id, uploaded: false } });
		expect(get(pointsHere).get(h.id)!.segments).toEqual(climb.segments);
		server.net.headBroken = false;
		vi.mocked(Date.now).mockImplementation(() => start + 31_000);
		await syncNow();
		expect(server.hike(h.id)!.line!.fileId).toBe(h.id);
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
	});

	it.each([
		['storage keeps losing the file', () => { server.objects.set = function (this: Map<string, Blob>) { return this; } as typeof server.objects.set; }, () => { delete (server.objects as Partial<typeof server.objects>).set; }],
		['storage does not answer the account', () => { server.net.headBroken = true; }, () => { server.net.headBroken = false; }]
	])('while %s, the file is sent less and less, however often the app syncs, and the count goes with the first success', async (_, breakIt, mendIt) => {
		const start = Date.now();
		let ahead = 0;
		vi.spyOn(Date, 'now').mockImplementation(() => start + ahead);
		breakIt();
		const h = await record();
		await syncNow();
		expect(hike(h.id).line).toMatchObject({ uploaded: false, attempts: 1, nextTryAt: start + 30_000 });
		for (ahead = 30_000; ahead <= 8 * 60_000; ahead += 30_000) await syncNow();
		// At 0, 30 s, 90 s, 3 min 30 and 7 min 30.
		expect(server.log.filter((l) => l.startsWith('upload:'))).toHaveLength(5);
		mendIt();
		ahead = 60 * 60_000;
		await syncNow();
		expect(server.hike(h.id)!.line!.fileId).toBe(h.id);
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
		for (const k of ['attempts', 'nextTryAt']) expect(hike(h.id).line).not.toHaveProperty(k);
	});

	it('the count of failed tries goes too when the hike was changed while the account answered with its line', async () => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		server.net.r2Put = 503;
		const h = await record();
		await syncNow();
		expect(hike(h.id).line!.attempts).toBe(1);
		server.net.r2Put = 200;
		vi.mocked(Date.now).mockImplementation(() => start + 31_000);
		const { fetch: real } = server;
		let edited = false;
		vi.stubGlobal('fetch', real);
		configureSession({ storage: memoryStorage(), baseUrl: BASE, fetch: (async (...a: Parameters<typeof fetch>) => {
			const req = a[0] as Request;
			const put = req.method === 'PUT' && req.url.includes('/v2/hikes/');
			const res = await real(...a);
			if (put && !edited) { edited = true; await updateHike(h.id, { notes: 'more' }); }
			return res;
		}) as typeof fetch });
		await signInAs('a');
		await syncNow();
		expect(edited).toBe(true);
		expect(hike(h.id)).toMatchObject({ notes: 'more', pending: true, line: { uploaded: true } });
		for (const k of ['attempts', 'untaken']) expect(hike(h.id).line).not.toHaveProperty(k);
	});

	it.each([['unverified', () => { server.net.verified = false; }], ['too-many', () => { server.net.uploadsAnHour = 0; }]] as const)('a line and a route held as %s at the next sign-in or start: only the address is worth asking about at once', async (held, breakIt) => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		breakIt();
		const h = await record();
		const [r] = await addRoutes([climb]);
		await syncNow();
		const route = () => get(ownRouteRecords).find((x) => x.id === r.id)!;
		for (const x of [hike(h.id).line, route()]) expect(x).toMatchObject({ uploaded: false, held, nextTryAt: start + 30_000 });
		Object.assign(server.net, { verified: true, uploadsAnHour: 30 });
		startSync();
		await vi.waitFor(() => expect(server.log.filter((l) => l === 'routes:get')).toHaveLength(2));
		await syncNow();
		for (const x of [hike(h.id).line, route()]) {
			if (held === 'unverified') {
				expect(x).toMatchObject({ uploaded: true });
				expect(x).not.toHaveProperty('held');
			} else expect(x).toMatchObject({ uploaded: false, held, attempts: 1, nextTryAt: start + 30_000 });
		}
	});

	it('a hike edited before its file came down keeps its line on the account', async () => {
		await fromAnotherPhone('h1');
		server.net.r2Get = 500;
		await syncNow();
		expect(hike('h1')).toMatchObject({ line: { needsFile: true } });
		await updateHike('h1', { notes: 'edited here' });
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).toMatchObject({ notes: 'edited here' });
		expect(server.hikePuts.at(-1)!.body).not.toHaveProperty('line');
		expect(server.hikePuts.at(-1)!.body).not.toHaveProperty('lineRemoved');
		expect(server.hike('h1')).toMatchObject({ notes: 'edited here', distanceM: 333.6, line: { fileId: 'h1' } });
		server.net.r2Get = 200;
		await syncNow();
		expect(hike('h1')).toMatchObject({ notes: 'edited here', pending: false });
		expect(get(pointsHere).get('h1')!.segments).toEqual(climb.segments);
		expect(uploads()).toEqual([]);
	});

	it('a record from the account never drops points held here', async () => {
		const h = await record();
		await setHikeVisible(h.id, false);
		await syncNow();
		server.putHike('user-a', h.id, theirs(h.id, { title: 'From the other phone' }));
		await syncNow();
		expect(hike(h.id)).toMatchObject({ title: 'From the other phone', visible: false, pending: false, line: { fileId: h.id, uploaded: true } });
		expect(hike(h.id).line!.needsFile).toBeFalsy();
		expect(get(pointsHere).get(h.id)).toMatchObject({ segments: climb.segments, marks: climb.marks });
		expect(server.log.filter((l) => l.startsWith('file:'))).toEqual([]);
	});

	it('a pulled hike with a line it has not got is marked needsFile and the file is fetched', async () => {
		await fromAnotherPhone('h1');
		server.net.r2Get = 500;
		await syncNow();
		expect(hike('h1')).toMatchObject({
			title: 'Climb', owner: 'user-a', pending: false, visible: true, distanceM: 333.6, ascentM: 110, movingS: 180,
			line: { fileId: 'h1', source: 'recorded', startedAt: T, endedAt: T + 260_000, bbox: [19.3, -33.411, 19.31, -33.4], uploaded: true, needsFile: true }
		});
		expect(get(pointsHere).has('h1')).toBe(false);
		expect(get(syncState).status).toBe('idle');
		server.net.r2Get = 200;
		await syncNow();
		expect(hike('h1').line!.needsFile).toBeFalsy();
		expect(await getAllPoints()).toMatchObject([{ id: 'h1', segments: climb.segments, marks: climb.marks }]);
		// It came from the account: nothing goes back up.
		expect(sent().filter((l) => !/^(file|r2get)/.test(l))).toEqual([]);
	});

	it('storage out of reach for a download: the line waits, and the rest of the run goes on', async () => {
		await fromAnotherPhone('h1');
		server.net.r2Down = true;
		await syncNow();
		expect(get(syncState).status).toBe('idle');
		expect(server.log).toContain('visits:get');
		expect(server.log).toContain('photos:get');
		expect(hike('h1').line).toMatchObject({ needsFile: true });
		server.net.r2Down = false;
		await syncNow();
		expect(hike('h1').line!.needsFile).toBeFalsy();
	});

	it('a pulled tombstone removes the points, whatever waits here', async () => {
		const [a, b] = [await record(), await record()];
		await syncNow();
		for (const h of [a, b]) server.putHike('user-a', h.id, theirs(h.id, { deleted: true, updatedAt: '2026-11-18T12:30:00.000Z' }));
		setClockForTests(() => '2026-11-18T15:00:00.000Z');
		await updateHike(b.id, { notes: 'mine, and later' });
		await syncNow();
		for (const h of [a, b]) expect(hike(h.id)).toMatchObject({ deleted: true, pending: false, line: null });
		expect(get(pointsHere).size).toBe(0);
		expect(await getAllPoints()).toEqual([]);
	});

	it('a hike deleted here stays deleted, though the account has a later copy', async () => {
		const h = await record();
		await syncNow();
		await deleteHike(h.id);
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Later', updatedAt: '2026-12-01T00:00:00.000Z' }));
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).toMatchObject({ deleted: true });
		expect(server.hike(h.id)).toMatchObject({ deleted: true, line: null });
		expect(hike(h.id)).toMatchObject({ deleted: true, pending: false });
		expect(server.objects.size).toBe(0);
	});

	it('lineRemoved is sent once and then forgotten', async () => {
		const h = await record();
		await syncNow();
		await removeLine(h.id);
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).toMatchObject({ lineRemoved: true, distanceM: h.distanceM });
		expect(server.hike(h.id)).toMatchObject({ line: null, distanceM: h.distanceM, title: 'Climb' });
		expect(server.objects.size).toBe(0);
		expect(hike(h.id)).toMatchObject({ line: null, pending: false, distanceM: h.distanceM });
		expect(hike(h.id)).not.toHaveProperty('lineRemoved');
		await updateHike(h.id, { notes: 'n' });
		await syncNow();
		expect(server.hikePuts.at(-1)!.body).not.toHaveProperty('lineRemoved');
	});

	it('a line removed here goes from a copy changed later on another phone too', async () => {
		const h = await record();
		await syncNow();
		await removeLine(h.id);
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Later' }));
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Later', line: null });
		expect(hike(h.id)).toMatchObject({ title: 'Later', line: null, pending: false });
	});

	it('a line removed on another phone goes here, with its points, and is not sent up again', async () => {
		const h = await record();
		await syncNow();
		server.putHike('user-a', h.id, theirs(h.id, { lineRemoved: true }));
		setClockForTests(() => '2026-11-18T15:00:00.000Z');
		await updateHike(h.id, { notes: 'edited here' });
		server.log.length = 0;
		await syncNow();
		expect(hike(h.id)).toMatchObject({ notes: 'edited here', line: null, visible: false, pending: false, distanceM: h.distanceM });
		expect(hike(h.id)).not.toHaveProperty('lineRemoved');
		expect(await getAllPoints()).toEqual([]);
		expect(server.hike(h.id)!.line).toBeNull();
		expect(uploads()).toEqual([]);
	});

	it('a line removed on another phone and changed here since is kept, and goes up again', async () => {
		const flat = { ...climb, segments: climb.segments.map((s) => s.map((p): typeof p => [p[0], p[1], null, p[3]])) };
		await logHike({ id: 'h1', routeId: null, date: null, notes: '', title: 'File' }, newLine('h1', flat, 'imported'));
		await syncNow();
		server.putHike('user-a', 'h1', theirs('h1', { lineRemoved: true }));
		const v = (700 + 10000) * 10;
		const read = async () => ({ size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) });
		await giveHeights('h1', Object.assign(read, { edition: 2, published: true }));
		expect(hike('h1')).toMatchObject({ pending: true, line: { uploaded: false } });
		await syncNow();
		expect(server.hike('h1')).toMatchObject({ line: { fileId: 'h1' }, figuresMark: 203 });
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', 'h1'))!)).segments[0][0][2]).toBe(700);
		expect(hike('h1')).toMatchObject({ pending: false, line: { uploaded: true } });
	});

	it('a pull does not undo a change to the points still waiting to go up', async () => {
		const h = await record();
		await syncNow();
		const { applyLine } = await import('$lib/tracks/store');
		const changed = climb.segments.map((s) => s.map((p): typeof p => [p[0], p[1], 500, p[3]]));
		await applyLine(h.id, (c) => ({ ...c, segments: changed, ascentM: 999, measuredOn: 203, pending: true, uploaded: false }));
		server.net.r2Put = 503;
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Renamed elsewhere' }));
		await syncNow();
		expect(hike(h.id)).toMatchObject({ title: 'Renamed elsewhere', ascentM: 999, line: { uploaded: false } });
		expect(get(pointsHere).get(h.id)!.segments).toEqual(changed);
		server.net.r2Put = 200;
		await requeueRefused('user-a');
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Renamed elsewhere', ascentM: 999 });
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', h.id))!)).segments).toEqual(changed);
	});

	it('visible is never sent', async () => {
		const h = await record();
		await syncNow();
		await setHikeVisible(h.id, false);
		await syncNow();
		expect(server.hikePuts).toHaveLength(1);
		await updateHike(h.id, { notes: 'n' });
		await syncNow();
		const allowed = ['routeId', 'title', 'description', 'hideEnds', 'showEndsChosen', 'date', 'notes', 'visibility', 'shareConfirmed', 'notesVisibility', 'plan', 'review',
			'startedAt', 'finishedAt', 'updatedAt', 'deleted', 'summary', 'routeFirst', 'distanceM', 'ascentM', 'movingS', 'figuresMark', 'line', 'lineRemoved'];
		for (const { body } of server.hikePuts) {
			expect(Object.keys(body).filter((k) => !allowed.includes(k))).toEqual([]);
			expect(Object.keys(body.line!).sort()).toEqual(['bbox', 'endedAt', 'fileId', 'line', 'source', 'startedAt']);
		}
		expect(hike(h.id).visible).toBe(false);
	});

	it('figures from the account replace these only with a greater mark', async () => {
		const h = await record();
		await syncNow();
		const { applyServerHike } = await import('$lib/journal/store');
		await applyServerHike({ ...hike(h.id), distanceM: 400, ascentM: 80, movingS: 170, measuredOn: 103 });
		const come = async (figuresMark: number | null, distanceM: number) => {
			// As the account has them, however they got there.
			const row = server.hikes.get(h.id)!;
			row.hike = { ...row.hike, distanceM, ascentM: 5, movingS: 6, figuresMark, title: `${distanceM}`, updatedAt: later, revision: row.hike.revision + 100 };
			const { applyServerHike: put } = await import('$lib/journal/store');
			await put({ ...hike(h.id), pending: false });
			await setMeta('syncCursor:user-a', 0);
			await syncNow();
		};
		for (const [m, d] of [[null, 1], [3, 2], [103, 3]] as const) {
			await come(m, d);
			expect(hike(h.id)).toMatchObject({ distanceM: 400, ascentM: 80, movingS: 170, measuredOn: 103 });
		}
		await come(203, 4);
		expect(hike(h.id)).toMatchObject({ title: '4', distanceM: 4, ascentM: 5, movingS: 6, measuredOn: 203, pending: false });
	});

	it('better figures than the account has are sent again with the copy it has, once', async () => {
		const h = await record();
		await syncNow();
		const { applyServerHike } = await import('$lib/journal/store');
		await applyServerHike({ ...hike(h.id), distanceM: 400, ascentM: 80, movingS: 170, measuredOn: 103, pending: true });
		// The other phone's newer words come while this one's figures wait, so the answer brings the words and the account the figures.
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Theirs' }));
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Theirs', distanceM: 400, figuresMark: 103, updatedAt: '2026-11-18T13:00:00Z' });
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', distanceM: 400, measuredOn: 103, pending: false });
		const n = server.hikePuts.length;
		await syncNow();
		expect(server.hikePuts).toHaveLength(n);
	});

	it('a height read from part of a map is never marked complete', async () => {
		const h = await record();
		await syncNow();
		let tiles = 0;
		const v = (700 + 10000) * 10;
		const losing = async () => {
			if (tiles++ > 0) throw new Error('no signal');
			return { size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) };
		};
		await giveHeights(h.id, Object.assign(losing, { edition: 2, published: true }));
		expect(tiles).toBeGreaterThan(1);
		expect(hike(h.id)).toMatchObject({ pending: false, ascentM: h.ascentM });
		expect(hike(h.id).measuredOn).toBeUndefined();
		await updateHike(h.id, { notes: 'n' });
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ ascentM: h.ascentM, figuresMark: null });
		expect(server.hikePuts.at(-1)!.body.figuresMark ?? null).toBeNull();
	});

	it("figures from a map that is not known say so with the least mark there is", async () => {
		const id = 'h1';
		const line = newLine(id, climb, 'imported');
		await logHike({ id, routeId: null, date: null, notes: '', title: 'File' }, { ...line, fields: { ...line.fields, line: { ...line.fields.line!, heightsFrom: 'map' } } });
		await syncNow();
		expect(server.hikePuts[0].body.figuresMark).toBe(0);
	});

	it("the file says its heights are the map's, and which map's, to the next device", async () => {
		const flat = climb.segments.map((s) => s.map((p): typeof p => [p[0], p[1], 700, p[3]]));
		await fromAnotherPhone('h1', { figuresMark: 203 }, trackOf({ id: 'h1', ...climb, segments: flat, source: 'imported', heightsFrom: 'map', terrain: 2 }));
		await syncNow();
		expect(hike('h1')).toMatchObject({ measuredOn: 203, pending: false, line: { heightsFrom: 'map', terrain: 2 } });
		expect(get(trackRecords).find((t) => t.id === 'h1')!.segments[0][0][2]).toBe(700);
	});

	it('times are compared as times', async () => {
		const other = await logHike({ routeId: 'r1', date: null, notes: '' });
		const h = await record();
		server.net.verified = false;
		await syncNow();
		await updateHike(other.id, { notes: 'n' });
		// Microseconds, from before the account kept milliseconds. As text it sorts before the very same time here.
		const row = server.hikes.get(h.id)!;
		row.hike = { ...row.hike, updatedAt: '2026-11-18T13:00:05.123456Z', title: 'Account', revision: 50 };
		const open = server.hold();
		const run = syncNow();
		await vi.waitFor(() => expect(server.held.count).toBe(1)); // the other hike's PUT is on its way
		setClockForTests(() => '2026-11-18T13:00:05.123Z');
		await updateHike(h.id, { title: 'Mine' }); // waiting when the pull comes
		open();
		await run;
		expect(hike(h.id)).toMatchObject({ title: 'Account', updatedAt: '2026-11-18T13:00:05.123Z', pending: false });
	});

	it('an unexpected failure with a file still sends the hikes, then shows as an error', async () => {
		const h = await record();
		const other = await logHike({ routeId: 'r1', date: null, notes: '' });
		vi.stubGlobal('CompressionStream', class { constructor() { throw new Error('none here'); } });
		await syncNow();
		expect(server.hike(other.id)).toBeDefined();
		expect(server.hike(h.id)).toMatchObject({ line: null });
		expect(get(syncState).status).toBe('error');
	});

	it("an export fetches the points of a hike's line that are not here, and says when it cannot", async () => {
		await fromAnotherPhone('h1');
		server.net.r2Get = 500;
		await syncNow();
		expect((await exportAll()).leftOut).toBe(1);
		server.net.r2Get = 200;
		const made = await exportAll();
		expect(made.leftOut).toBe(0);
		expect(JSON.parse(made.json).hikes[0].gpx).toContain('<trkpt');
		expect(server.log.filter((l) => l.startsWith('file:'))).toHaveLength(3);
	});

	it('an export waits for the hikes to be read, and there is none where they cannot be', async () => {
		const h = await record();
		hikes.set(new Map());
		journalLoaded.set(false);
		expect(JSON.parse((await exportAll()).json).hikes.map((x: Hike) => x.id)).toEqual([h.id]);
		journalLoaded.set(false);
		vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => { throw new Error('no'); });
		await expect(exportAll()).rejects.toThrow('no');
		vi.mocked(IDBObjectStore.prototype.getAll).mockRestore();
		await hydrate();
	});

	/** The account gives this phone's recording's line to another hike that the phone has not heard of. */
	async function givenToAnother(h: Hike): Promise<void> {
		server.putHike('user-a', 'mine', write({ title: 'Mine', line: server.hike(h.id)!.line as never, updatedAt: later }));
		expect(server.hike('mine')!.line!.fileId).toBe(h.id);
	}

	it('a recording the hiker named is never deleted because another hike has its line', async () => {
		await fromAnotherPhone('file');
		server.putHike('user-a', 'mine', write({ title: 'Mine', line: theirs('file').line, updatedAt: later }));
		server.hikes.delete('file');
		await logHike({ id: 'file', routeId: 'r1', date: '2026-11-18', notes: '', title: 'Up with Ma', visibility: 'PRIVATE' }, newLine('file', climb, 'recorded'));
		await syncNow();
		await syncNow();
		for (const h of [hike('file'), server.hike('file')!]) expect(h).toMatchObject({ deleted: false, title: 'Up with Ma', routeId: 'r1', date: '2026-11-18', line: null });
		expect(hike('file')).toMatchObject({ pending: false });
		expect(hike('mine')).toMatchObject({ line: { fileId: 'file' } });
		expect(get(syncState)).toMatchObject({ status: 'idle', errorCount: 0, pendingCount: 0 });
		expect(get(pointsHere).get('file')!.segments).toEqual(climb.segments);
	});

	it('a recording the hiker named is kept on the account when another hike takes its line', async () => {
		const h = await record({ visibility: 'PRIVATE', title: 'Up with Ma', routeId: 'r1' });
		await syncNow();
		const before = server.hike(h.id)!.revision;
		await givenToAnother(h);
		expect(server.hike(h.id)).toMatchObject({ deleted: false, title: 'Up with Ma', routeId: 'r1', line: null, distanceM: h.distanceM });
		expect(server.hike(h.id)!.revision).toBeGreaterThan(before);
		await syncNow();
		expect(hike(h.id)).toMatchObject({ deleted: false, title: 'Up with Ma', routeId: 'r1', line: null, pending: false });
		expect(hike('mine')).toMatchObject({ pending: false, line: { fileId: h.id } });
		expect(server.hike(h.id)!.deleted).toBe(false);
		expect(get(pointsHere).has(h.id)).toBe(true);
	});

	it('a hike another phone added a photo to is not deleted here', async () => {
		const h = await record({ visibility: 'PRIVATE' });
		await syncNow();
		server.photos.set('p1', { hikeId: h.id, deleted: false });
		await givenToAnother(h);
		// This phone has read past what became of its own.
		await setMeta('syncCursor:user-a', server.hike(h.id)!.revision);
		await syncNow();
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ deleted: false, title: 'Climb', line: null });
		expect(server.photos.get('p1')!.deleted).toBe(false);
		expect(hike(h.id)).toMatchObject({ deleted: false, title: 'Climb', line: null });
	});

	it('of two hikes here with one line, the one with the id of its file is left without it, and nothing is sent for that', async () => {
		const h = await record({ visibility: 'PRIVATE' });
		await syncNow();
		await givenToAnother(h);
		await setMeta('syncCursor:user-a', server.hike(h.id)!.revision);
		const puts = server.hikePuts.length;
		await syncNow();
		expect(hike(h.id)).toMatchObject({ deleted: false, line: null, visible: false, pending: false, distanceM: h.distanceM, updatedAt: h.updatedAt });
		expect(hike(h.id)).not.toHaveProperty('measuredOn');
		expect(hike('mine')).toMatchObject({ pending: false, line: { fileId: h.id, uploaded: true } });
		expect(server.hikePuts).toHaveLength(puts);
		expect(get(pointsHere).has(h.id)).toBe(true);
	});

	it.each([['left without it', false], ['then deleted on another phone', true]])('a line that moves to another hike on the account keeps its points here, with storage out of reach: the hike that had it is %s', async (_, deleted) => {
		const h = await record({ visibility: 'PRIVATE' });
		await setHikeVisible(h.id, false);
		await syncNow();
		await givenToAnother(h);
		if (deleted) server.putHike('user-a', h.id, theirs(h.id, { deleted: true }));
		expect(server.hike(h.id)).toMatchObject({ deleted, line: null });
		server.net.r2Get = 500;
		// The two do not come together.
		server.setPageSize(1);
		server.log.length = 0;
		await syncNow();
		expect(hike(h.id)).toMatchObject({ deleted, line: null });
		expect(hike('mine')).toMatchObject({ visible: false, line: { fileId: h.id, uploaded: true } });
		expect(hike('mine').line!.needsFile).toBeFalsy();
		expect(await getAllPoints()).toMatchObject([{ id: h.id, segments: climb.segments, marks: climb.marks }]);
		expect(server.log.filter((l) => /^(file|r2get)/.test(l))).toEqual([]);
	});

	it('a run that ends between the two keeps the points for the next', async () => {
		const h = await record({ visibility: 'PRIVATE' });
		await syncNow();
		await givenToAnother(h);
		server.net.r2Get = 500;
		server.setPageSize(1);
		const { fetch: real } = server;
		let pulls = 0;
		configureSession({ storage: memoryStorage(), baseUrl: BASE, fetch: (async (...a: Parameters<typeof fetch>) => {
			const url = a[0] instanceof Request ? a[0].url : String(a[0]);
			if (/v2\/hikes\?/.test(url) && ++pulls === 2) throw new TypeError('Failed to fetch');
			return real(...a);
		}) as typeof fetch });
		await signInAs('a');
		await syncNow();
		expect(hike(h.id)).toMatchObject({ deleted: false, line: null });
		expect(get(hikes).has('mine')).toBe(false);
		expect(get(syncState).status).toBe('offline');
		expect(get(pointsHere).has(h.id)).toBe(true);
		await syncNow();
		expect(hike('mine').line!.needsFile).toBeFalsy();
		expect((await getAllPoints()).map((p) => p.id)).toEqual([h.id]);
	});

	it('a hike edited here before the one that took its line is heard of keeps the points too', async () => {
		const h = await record({ visibility: 'PRIVATE', notes: 'n' });
		await syncNow();
		await givenToAnother(h);
		server.net.r2Get = 500;
		await updateHike(h.id, { notes: 'more' });
		await syncNow();
		expect(hike(h.id)).toMatchObject({ notes: 'more', line: null, pending: false });
		expect(hike('mine').line!.needsFile).toBeFalsy();
		expect(get(pointsHere).get(h.id)!.segments).toEqual(climb.segments);
	});

	it('another line in place of one only this phone has: that one is kept, and goes up', async () => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		server.net.verified = false;
		const h = await record();
		await syncNow();
		await fromAnotherPhone('file');
		const { line } = theirs('file');
		server.hikes.delete('file');
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Theirs', line }));
		expect(server.hike(h.id)!.line!.fileId).toBe('file');
		await syncNow();
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', line: { fileId: h.id, uploaded: false } });
		expect(get(pointsHere).get(h.id)!.segments).toEqual(climb.segments);
		server.net.verified = true;
		vi.mocked(Date.now).mockImplementation(() => start + 31_000);
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Theirs', line: { fileId: h.id } });
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', pending: false, line: { fileId: h.id, uploaded: true } });
		expect(get(pointsHere).get(h.id)!.segments).toEqual(climb.segments);
	});

	it('past the uploads of an hour the rest wait, and the run goes on', async () => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		const all: Hike[] = [];
		for (let i = 0; i < 32; i++) all.push(await record());
		await syncNow();
		expect(server.objects.size).toBe(30);
		const waiting = all.filter((h) => !hike(h.id).line!.uploaded);
		expect(waiting).toHaveLength(2);
		for (const h of waiting) {
			expect(hike(h.id)).toMatchObject({ pending: false, line: { attempts: 1, nextTryAt: start + 30_000, held: 'too-many' } });
			expect(server.hike(h.id)).toMatchObject({ title: 'Climb', line: null });
		}
		expect(server.log).toContain('visits:get');
		expect(server.log).toContain('photos:get');
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 2, errorCount: 0 });
		vi.mocked(Date.now).mockImplementation(() => start + 61 * 60_000);
		await syncNow();
		expect(server.objects.size).toBe(32);
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0 });
	});

	it('a file the account refuses never hides that it refused the hike, and what is said of the hike waits', async () => {
		const h = await record();
		const report = await fileReport({ routeId: 'r1', category: 'FIRE', hikeId: h.id });
		server.refuse.add(h.id);
		server.net.r2Put = 503;
		await syncNow();
		expect(hike(h.id).syncError).toBe('That route does not exist.');
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
		server.net.quota = 10;
		await syncNow();
		expect(hike(h.id)).toMatchObject({ syncError: 'That route does not exist.', line: { uploaded: false, refused: QUOTA_FULL } });
		expect(server.reportPuts).toEqual([]);
		expect(await getOutboxFor('user-a')).toMatchObject([{ id: report }]);
		server.refuse.clear();
		await requeueRefused('user-a');
		await syncNow();
		expect(hike(h.id).syncError).toBeUndefined();
		expect(server.reportPuts.map((r) => r.id)).toEqual([report]);
		expect(get(syncState)).toMatchObject({ errorCount: 1 });
	});

	it('a line held for too many uploads keeps its wait when the hike it is of was refused', async () => {
		const h = await record();
		server.refuse.add(h.id);
		server.net.uploadsAnHour = 0;
		await syncNow();
		const { nextTryAt } = hike(h.id).line!;
		expect(hike(h.id)).toMatchObject({ syncError: 'That route does not exist.', line: { held: 'too-many' } });
		await requeueRefused('user-a');
		expect(hike(h.id)).toMatchObject({ pending: true, line: { held: 'too-many', nextTryAt } });
	});

	it('storage out of reach, and the account not: the hike goes, and its file after a wait', async () => {
		const h = await record();
		server.net.r2Down = true;
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ line: null });
		expect(hike(h.id).line).toMatchObject({ attempts: 1, nextTryAt: expect.any(Number) });
		// Each try counts towards the uploads of an hour: not one with every sync.
		await syncNow();
		expect(uploads()).toHaveLength(1);
		server.net.r2Down = false;
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31_000);
		await syncNow();
		expect(server.hike(h.id)!.line!.fileId).toBe(h.id);
	});

	it('a hike changed while its file goes up keeps the change, and the file counts', async () => {
		const h = await record();
		const open = server.hold();
		const run = syncNow();
		await vi.waitFor(() => expect(server.held.count).toBe(1));
		await updateHike(h.id, { notes: 'meanwhile' });
		open();
		await run;
		expect(server.hike(h.id)).toMatchObject({ notes: 'meanwhile', line: { fileId: h.id } });
		expect(uploads()).toHaveLength(2);
	});

	it("another account's hikes are not sent, nor their files", async () => {
		const h = await record();
		await signOut();
		await signInAs('b');
		await syncNow();
		expect(sent()).toEqual([]);
		expect(hike(h.id)).toMatchObject({ owner: 'user-a', pending: true, line: { uploaded: false } });
	});

	it('"I walked this" is one write: the hike takes the file the route has', async () => {
		const [r] = await addRoutes([climb]);
		const { applyRoute } = await import('$lib/library/routes');
		await applyRoute(r.id, (x) => ({ ...x!, owner: 'user-a', pending: false, uploaded: true }));
		server.putFile('user-a', r.id, await encodeTrackFile(trackOf({ id: r.id, ...climb })));
		server.putRoute('user-a', r.id, { name: 'Climb', source: 'IMPORTED', addedAt: later, distanceM: 1, updatedAt: '2026-11-18T10:00:00.000Z', deleted: false });
		const h = await walkedRoute(r.id, '2026-11-18', 'PRIVATE');
		await syncNow();
		expect(sent()).toEqual([`hike:${h.id}`]);
		expect(server.hike(h.id)!.line!.fileId).toBe(r.id);
		expect(server.route(r.id)!.deleted).toBe(true);
		expect(server.objects.size).toBe(1);
		expect(get(pointsHere).has(r.id)).toBe(true);
	});

	it('"I walked this" of a route whose file has gone meanwhile sends the file again, and loses no point', async () => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		const [r] = await addRoutes([climb]);
		const { applyRoute } = await import('$lib/library/routes');
		await applyRoute(r.id, (x) => ({ ...x!, owner: 'user-a', pending: false, uploaded: true }));
		const h = await walkedRoute(r.id, '2026-11-18', 'PRIVATE');
		await syncNow();
		expect(get(pointsHere).has(r.id)).toBe(true);
		vi.mocked(Date.now).mockImplementation(() => start + 31_000);
		await syncNow();
		expect(server.hike(h.id)!.line!.fileId).toBe(r.id);
	});
});

describe('a hike that is a part of its recording', () => {
	const minute = (n: number) => T + n * 60_000;
	const iso = (ms: number) => new Date(ms).toISOString();
	/** Twelve points, one a minute, each far enough to one side to be kept when the line is simplified. */
	const twelve = Array.from({ length: 12 }, (_, i): TrackPt => [19.3 + (i % 2) * 0.0005, Number((-33.4 + i * 0.0009).toFixed(4)), 100 + i * 10, minute(i)]);
	const recording: ParsedTrack = { name: 'Walk', segments: [twelve], marks: [] };
	const walk = (over: Partial<Parameters<typeof logHike>[0]> = {}) => {
		const id = crypto.randomUUID();
		return logHike({ id, routeId: null, date: '2026-11-18', notes: '', title: 'Walk', startedAt: iso(minute(0)), finishedAt: iso(minute(11)), ...over }, newLine(id, recording, 'recorded'));
	};
	const lastBody = () => server.hikePuts.at(-1)!.body;
	/** All that is said of the line is of these points, the first and the last of them included, and no number of another is in it. */
	function isOf(x: HikeWrite | ServerHike, first: number, last: number) {
		const inside = twelve.slice(first, last + 1);
		const { distanceM, ascentM, movingS, bbox } = measure({ segments: [inside] });
		expect(x.line!.line).toEqual([inside.map((p) => [p[0], p[1]])]);
		expect(x.line!.bbox).toEqual(bbox);
		expect([x.line!.startedAt, x.line!.endedAt, x.startedAt, x.finishedAt].map((t) => Date.parse(t!))).toEqual([minute(first), minute(last), minute(first), minute(last)]);
		expect(x).toMatchObject({ distanceM, ascentM, movingS });
		const summary = x.summary as HikeSummary | null | undefined;
		if (summary) {
			const elapsedS = (last - first) * 60;
			expect(summary.shape).toEqual([inside.map((p) => [p[0], p[1]])]);
			expect(summary.actual.elapsedS).toBe(elapsedS);
			expect(summary.profile).toEqual(walkedFigures({ segments: [inside] }, elapsedS).profile);
			expect(summary.profile!.at(-1)!.distanceM).toBe(Math.round(distanceM!));
		}
		const numbers = new Set(JSON.stringify(x).match(/-?\d+\.\d+/g)!.map(Number));
		for (const p of twelve) if (!inside.includes(p)) expect(numbers.has(p[1])).toBe(false);
	}
	/** The summary made of the hike while it is the whole of its recording, which has all of that to give away. */
	async function wholeSummary(id: string): Promise<MeasuredSummary> {
		await loadTracks();
		const s = await makeSummary(hike(id), lineOf(hike(id), get(trackRecords))!);
		expect(s.shape.flat()).toHaveLength(12);
		expect(s.profile).toHaveLength(12);
		expect(s.actual.elapsedS).toBe(11 * 60);
		return s;
	}
	/** The hike here, and what is shown of its recording, which has the hike's id unless `of` is another hike. */
	function hereIs(id: string, first: number, last: number, of = id) {
		const inside = twelve.slice(first, last + 1);
		const { distanceM, bbox } = measure({ segments: [inside] });
		expect(get(pointsHere).get(id)!.segments).toEqual([twelve]);
		expect(get(trackRecords).find((t) => t.id === id)!.segments).toEqual([inside]);
		expect(hike(of)).toMatchObject({ distanceM, startedAt: iso(minute(first)), finishedAt: iso(minute(last)), line: { startedAt: minute(first), endedAt: minute(last), bbox } });
	}
	beforeEach(async () => { await signInAs('a'); });

	it('what the account is sent of a trimmed hike has no point outside its part', async () => {
		const h = await walk();
		await setSummary(h.id, await wholeSummary(h.id));
		await movePart(h.id, { from: minute(2), to: minute(9) });
		await syncNow();
		isOf(lastBody(), 2, 9);
		expect(lastBody().summary).toMatchObject({ part: { from: minute(2), to: minute(9) } });
		expect(lastBody().line!.part).toEqual({ from: iso(minute(2)), to: iso(minute(9)), movedAt: iso(hike(h.id).line!.part!.movedAt) });
		isOf(server.hike(h.id)!, 2, 9);
		// Moved again, once the account has it.
		await movePart(h.id, { from: null, to: minute(7) });
		await syncNow();
		isOf(lastBody(), 0, 7);
		isOf(server.hike(h.id)!, 0, 7);
		hereIs(h.id, 0, 7);
		expect(hike(h.id)).toMatchObject({ pending: false });
		expect(hike(h.id).line).not.toHaveProperty('partWaiting');
		for (const { body } of server.hikePuts) {
			expect(Object.keys(body.line!).sort()).toEqual(['bbox', 'endedAt', 'fileId', 'line', 'part', 'source', 'startedAt']);
			expect(JSON.stringify(body)).not.toMatch(/partWaiting|removedFile/);
		}
	});

	it('a summary that was not made again when the ends were moved is sent as one of the part', async () => {
		const h = await walk();
		const whole = await wholeSummary(h.id);
		await movePart(h.id, { from: null, to: minute(7) });
		await applyServerHike({ ...hike(h.id), summary: keptSummary(whole) });
		await syncNow();
		isOf(lastBody(), 0, 7);
		expect(lastBody().summary).toMatchObject({ part: { from: null, to: minute(7) }, actual: { elapsedS: 7 * 60 } });
	});

	it('a trim is sent though the file waits to go up', async () => {
		const h = await walk();
		await syncNow();
		await applyServerHike({ ...hike(h.id), line: { ...hike(h.id).line!, uploaded: false } });
		server.net.uploadsAnHour = 0;
		await movePart(h.id, { from: null, to: minute(7) });
		await syncNow();
		isOf(lastBody(), 0, 7);
		isOf(server.hike(h.id)!, 0, 7);
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: false, held: 'too-many' } });
		expect(hike(h.id).line).not.toHaveProperty('partWaiting');
		hereIs(h.id, 0, 7);
	});

	it('a trim of a line the account has not got waits with its file', async () => {
		const start = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => start);
		server.net.verified = false;
		const h = await walk();
		await syncNow();
		await movePart(h.id, { from: null, to: minute(7) });
		// Its name is changed on another phone, which knows nothing of the trim.
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Theirs' }));
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Theirs', line: null });
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', pending: false, line: { uploaded: false, partWaiting: true } });
		hereIs(h.id, 0, 7);
		const puts = server.hikePuts.length;
		await syncNow();
		expect(server.hikePuts).toHaveLength(puts);
		server.net.verified = true;
		vi.mocked(Date.now).mockImplementation(() => start + 31_000);
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Theirs' });
		isOf(server.hike(h.id)!, 0, 7);
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
		expect(hike(h.id).syncError).toBeUndefined();
		expect(hike(h.id).line).not.toHaveProperty('partWaiting');
	});

	it('a trim of a line that is another hike\'s is not sent', async () => {
		const h = await walk();
		await movePart(h.id, { from: null, to: minute(7) });
		await applyServerHike({ ...hike(h.id), line: { ...hike(h.id).line!, refused: LINE_TAKEN, nextTryAt: Date.now() + 60_000 } });
		await syncNow();
		expect(server.hikePuts).toHaveLength(1);
		expect(lastBody()).not.toHaveProperty('line');
		expect(hike(h.id).line).toMatchObject({ partWaiting: true });
	});

	it('the file sent up is the whole recording', async () => {
		const h = await walk();
		await movePart(h.id, { from: minute(2), to: minute(7) });
		await syncNow();
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', h.id))!)).segments).toEqual([twelve]);
	});

	it('a trim from a fast clock is sent once', async () => {
		const h = await walk();
		await syncNow();
		server.net.clock = '2026-11-18T12:30:00.000Z';
		setClockForTests(() => '2026-11-19T12:30:00.000Z');
		await movePart(h.id, { from: null, to: minute(7) });
		await syncNow();
		expect(hike(h.id).line!.part!.movedAt).toBe(Date.parse(server.net.clock));
		const puts = server.hikePuts.length;
		await syncNow();
		expect(server.hikePuts).toHaveLength(puts);
		// An edit made after it does not send the move as a new one.
		server.net.clock = '2026-11-18T12:40:00.000Z';
		await updateHike(h.id, { notes: 'n' });
		await syncNow();
		expect(server.hike(h.id)!.line!.part!.movedAt).toBe('2026-11-18T12:30:00Z');
	});

	/** Does `fn` once, after the account has taken the next hike and before this phone hears of it. */
	async function whileSending(fn: () => Promise<unknown>): Promise<void> {
		const { fetch: real } = server;
		let done = false;
		configureSession({ storage: memoryStorage(), baseUrl: BASE, fetch: (async (...a: Parameters<typeof fetch>) => {
			const req = a[0] as Request;
			const put = req.method === 'PUT' && req.url.includes('/v2/hikes/');
			const res = await real(...a);
			if (put && !done) { done = true; await fn(); }
			return res;
		}) as typeof fetch });
		await signInAs('a');
		await syncNow();
		expect(done).toBe(true);
	}

	it('moved again while it was being sent, it goes again', async () => {
		const h = await walk();
		await syncNow();
		await movePart(h.id, { from: null, to: minute(7) });
		server.hikePuts.length = 0;
		await whileSending(() => movePart(h.id, { from: null, to: minute(5) }));
		await syncNow();
		expect(server.hikePuts.map((p) => p.body.line!.part!.to)).toEqual([7, 5].map((n) => new Date(minute(n)).toISOString()));
		isOf(server.hike(h.id)!, 0, 5);
		hereIs(h.id, 0, 5);
		expect(hike(h.id).line).not.toHaveProperty('partWaiting');
	});

	it('another edit while it was being sent: the account has the marks, and when it says they were moved', async () => {
		const h = await walk();
		await syncNow();
		server.net.clock = '2026-11-18T12:30:00.000Z';
		setClockForTests(() => '2026-11-19T12:30:00.000Z');
		await movePart(h.id, { from: null, to: minute(7) });
		await whileSending(() => updateHike(h.id, { notes: 'n' }));
		expect(hike(h.id)).toMatchObject({ pending: true, notes: 'n', line: { part: { to: minute(7), movedAt: Date.parse('2026-11-18T12:30:00Z') } } });
		expect(hike(h.id).line).not.toHaveProperty('partWaiting');
	});

	it('an answer from the account never drops marks moved here later', async () => {
		const h = await walk();
		await syncNow();
		await movePart(h.id, { from: null, to: minute(7) });
		const { movedAt } = hike(h.id).line!.part!;
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Theirs' }));
		// The trim cannot be sent, and the other phone's words are heard all the same.
		server.fail.add(h.id);
		await syncNow();
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', pending: true, line: { part: { to: minute(7), movedAt }, partWaiting: true } });
		hereIs(h.id, 0, 7);
		server.fail.clear();
		vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Theirs' });
		isOf(server.hike(h.id)!, 0, 7);
	});

	it('a hike that takes a recording trimmed on another phone is that part here too', async () => {
		const made = await walk();
		await syncNow();
		const whole = hike(made.id);
		await movePart(made.id, { from: null, to: minute(7) });
		await syncNow();
		// This phone has it as the hiker's own hike, and has not heard of the trim.
		await applyServerHike({ ...whole, id: 'own', title: 'Mine', pending: true });
		await applyServerHike({ ...whole, line: null, visible: false });
		await syncNow();
		isOf(server.hike('own')!, 0, 7);
		expect(hike('own')).toMatchObject({ title: 'Mine', pending: false });
		hereIs(made.id, 0, 7, 'own');
		expect(hike(made.id)).toMatchObject({ line: null, finishedAt: iso(minute(7)) });
	});

	it('marks the account has that are later take the place of those here, with figures measured worse', async () => {
		const h = await walk();
		await syncNow();
		await movePart(h.id, { from: null, to: minute(7) });
		await applyServerHike({ ...hike(h.id), measuredOn: 103 });
		const five = measure({ segments: [twelve.slice(0, 5)] });
		const at = { startedAt: iso(minute(0)), finishedAt: iso(minute(4)) };
		const line = {
			...server.hike(h.id)!.line!, startedAt: at.startedAt, endedAt: at.finishedAt, bbox: [...five.bbox], line: [twelve.slice(0, 5).map((p) => [p[0], p[1]])],
			part: { from: null, to: at.finishedAt, movedAt: later }
		};
		server.putHike('user-a', h.id, theirs(h.id, { ...at, line, distanceM: five.distanceM, ascentM: five.ascentM, movingS: five.movingS, figuresMark: 3, updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		hereIs(h.id, 0, 4);
		isOf(server.hike(h.id)!, 0, 4);
		expect(hike(h.id)).toMatchObject({ measuredOn: 3, pending: false });
		expect(hike(h.id).line).not.toHaveProperty('partWaiting');
	});

	it('a line the account has lost, and still has the marks of, is that part here and goes up as that', async () => {
		const h = await walk();
		await syncNow();
		const before = hike(h.id);
		await movePart(h.id, { from: null, to: minute(7) });
		await syncNow();
		server.putHike('user-a', h.id, theirs(h.id, { lineRemoved: true }));
		expect(server.hike(h.id)).toMatchObject({ line: null, part: { to: '2026-11-18T08:07:00Z' } });
		// This phone has not heard of the marks, and its points have changed since they went up.
		await applyServerHike({ ...before, line: { ...before.line!, uploaded: false } });
		server.net.verified = false;
		await syncNow();
		hereIs(h.id, 0, 7);
		server.net.verified = true;
		await requeueRefused('user-a');
		await syncNow();
		isOf(server.hike(h.id)!, 0, 7);
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
	});

	it('a hike that comes with marks and no line shows nothing of the whole', async () => {
		const h = await walk();
		const whole = await wholeSummary(h.id);
		await setSummary(h.id, whole);
		await syncNow();
		const { summary } = server.hike(h.id)!;
		expect((summary as HikeSummary).shape.flat()).toHaveLength(12);
		await movePart(h.id, { from: null, to: minute(7) });
		await syncNow();
		server.putHike('user-a', h.id, { ...theirs(h.id, { lineRemoved: true }), summary });
		await syncNow();
		expect(hike(h.id)).toMatchObject({ line: null, finishedAt: iso(minute(7)), pending: false, summary: { shape: [], profile: null, actual: { elapsedS: 7 * 60 } } });
	});

	it('better figures here of the same part bring no profile or time of another with them', async () => {
		const h = await walk();
		const whole = await wholeSummary(h.id);
		await setSummary(h.id, whole);
		await movePart(h.id, { from: null, to: minute(5) });
		await syncNow();
		await applyServerHike({ ...hike(h.id), summary: keptSummary(whole), measuredOn: 103 });
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Theirs' }));
		await syncNow();
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', measuredOn: 103, summary: { part: { to: minute(5) }, actual: { elapsedS: 5 * 60 } } });
		setClockForTests(() => '2026-11-18T14:00:00.000Z');
		await updateHike(h.id, { notes: 'n' });
		await syncNow();
		isOf(lastBody(), 0, 5);
		isOf(server.hike(h.id)!, 0, 5);
	});

	it('a trim that the account hears of after a later title leaves it no summary of the whole', async () => {
		const h = await walk();
		await setSummary(h.id, await wholeSummary(h.id));
		await syncNow();
		server.putHike('user-a', h.id, theirs(h.id, { title: 'Theirs' }));
		await movePart(h.id, { from: null, to: minute(7) });
		server.hikePuts.length = 0;
		await syncNow();
		expect(server.hike(h.id)).toMatchObject({ title: 'Theirs', summary: { part: { to: minute(7) } } });
		isOf(server.hike(h.id)!, 0, 7);
		expect(hike(h.id)).toMatchObject({ title: 'Theirs', pending: false });
		expect(server.hikePuts).toHaveLength(2);
		await syncNow();
		expect(server.hikePuts).toHaveLength(2);
	});

	/** Nearly a day, which is as long as the sign-in here lasts, with a run each so many minutes. */
	async function aDayOfRuns(everyMin: number): Promise<void> {
		const start = Date.now();
		const clock = vi.spyOn(Date, 'now');
		for (let m = everyMin; m <= 23 * 60; m += everyMin) {
			clock.mockReturnValue(start + m * 60_000);
			await syncNow();
		}
	}
	/** The times a file was sent up, and a hike. */
	const sends = () => [server.log.filter((l) => l.startsWith('r2put:')).length, server.hikePuts.length];

	it.each<[string, PartEnds | null]>([['whole', null], ['trimmed', { from: null, to: T + 7 * 60_000 }]])(
		'a line where the account has only the marks of another recording is taken, and then left alone: %s', async (_, ends) => {
			const h = await walk();
			if (ends) await movePart(h.id, ends);
			const at = { startedAt: iso(T - 180 * 60_000), finishedAt: iso(T - 120 * 60_000) };
			server.putFile('user-a', 'other', new Blob(['x']));
			const other = { fileId: 'other', source: 'RECORDED', startedAt: at.startedAt, endedAt: at.finishedAt, bbox: null, line: null, part: { from: null, to: at.finishedAt, movedAt: later } } as HikeWrite['line'];
			server.putHike('user-a', h.id, write({ title: 'Walk', ...at, line: other }));
			server.putHike('user-a', h.id, write({ title: 'Walk', ...at, lineRemoved: true }));
			expect(server.hike(h.id)).toMatchObject({ line: null, part: { to: '2026-11-18T06:00:00Z' } });
			await syncNow();
			expect(server.hike(h.id)!.line).toMatchObject({ fileId: h.id });
			isOf(server.hike(h.id)!, 0, ends ? 7 : 11);
			hereIs(h.id, 0, ends ? 7 : 11);
			expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
			for (const k of ['partWaiting', 'untaken']) expect(hike(h.id).line).not.toHaveProperty(k);
			const before = sends();
			expect(before[0]).toBe(1);
			await aDayOfRuns(60);
			expect(sends()).toEqual(before);
		});

	it('a line moved to the same ends before the account heard of them is taken without going up twice', async () => {
		const h = await walk();
		await movePart(h.id, { from: null, to: minute(7) });
		const at = { startedAt: iso(minute(0)), finishedAt: iso(minute(7)) };
		server.putFile('user-a', 'other', new Blob(['x']));
		const other = { fileId: 'other', source: 'RECORDED', startedAt: at.startedAt, endedAt: at.finishedAt, bbox: null, line: null, part: { from: null, to: at.finishedAt, movedAt: later } } as HikeWrite['line'];
		server.putHike('user-a', h.id, write({ title: 'Walk', ...at, line: other }));
		server.putHike('user-a', h.id, write({ title: 'Walk', ...at, lineRemoved: true }));
		await syncNow();
		isOf(server.hike(h.id)!, 0, 7);
		expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true, part: { movedAt: Date.parse(later) } } });
		expect(sends()[0]).toBe(1);
	});

	it.each<[string, PartEnds | undefined]>([['the whole', undefined], ['an older and wider trim', { from: null, to: T + 9 * 60_000 }]])(
		'a line from a backup, without its points, is no later than the trim the account has: %s', async (_, ends) => {
			const h = await walk();
			if (ends) await movePart(h.id, ends);
			const before = hike(h.id);
			const backup = (withPoints: boolean) => serialize({
				hikes: [before], routeNotes: [], lines: withPoints ? [{ ...trackOf({ id: h.id, source: 'recorded', segments: [twelve] }), whole: true } as WholeLine] : []
			});
			await syncNow();
			await movePart(h.id, { from: null, to: minute(7) });
			await syncNow();
			const { movedAt } = server.hike(h.id)!.line!.part!;
			server.putHike('user-a', h.id, theirs(h.id, { lineRemoved: true }));
			await clearLibrary();
			await setMeta('syncCursor:user-a', 0);
			await importFile(backup(false), 'merge');
			expect(hike(h.id).line).toMatchObject({ fileId: h.id, needsFile: true });
			expect(get(pointsHere).has(h.id)).toBe(false);
			await syncNow();
			await syncNow();
			expect(hike(h.id).line?.part?.movedAt ?? 0).toBeLessThanOrEqual(Date.parse(movedAt));
			expect(server.hike(h.id)).toMatchObject({ line: null, part: { movedAt } });
			await importFile(backup(true), 'merge');
			expect(get(pointsHere).has(h.id)).toBe(true);
			for (let i = 0; i < 3; i++) await syncNow();
			isOf(server.hike(h.id)!, 0, 7);
			hereIs(h.id, 0, 7);
			expect(server.hike(h.id)!.line!.part!.movedAt).toBe(movedAt);
			expect(hike(h.id)).toMatchObject({ pending: false, line: { uploaded: true } });
		});

	/** The hike made for a recording was trimmed on another phone and lost its line; the hiker's own hike here has that line, and the account has not heard of it. */
	async function ownOfTrimmed(): Promise<{ made: string; before: number[] }> {
		const { id } = await walk();
		await syncNow();
		const whole = hike(id);
		await movePart(id, { from: null, to: minute(7) });
		await syncNow();
		server.putHike('user-a', id, theirs(id, { lineRemoved: true }));
		expect(server.objects.has(server.key('user-a', id))).toBe(false);
		await applyServerHike({ ...whole, id: 'own', title: 'Mine', pending: true, line: { ...whole.line!, untaken: true } });
		await applyServerHike({ ...whole, line: null, visible: false });
		return { made: id, before: sends() };
	}
	async function ownIsThePart(made: string): Promise<void> {
		isOf(server.hike('own')!, 0, 7);
		expect(server.hike('own')!.line!.part).toEqual(server.hike(made)!.part);
		hereIs(made, 0, 7, 'own');
		expect(hike('own')).toMatchObject({ title: 'Mine', pending: false, line: { uploaded: true } });
		for (const k of ['partWaiting', 'untaken', 'attempts']) expect(hike('own').line).not.toHaveProperty(k);
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0, errorCount: 0 });
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', made))!)).segments).toEqual([twelve]);
		const done = sends();
		await aDayOfRuns(60);
		expect(sends()).toEqual(done);
	}

	it('a hike that has the file of one trimmed on another phone takes its marks, and the account the line', async () => {
		const { made, before } = await ownOfTrimmed();
		server.putFile('user-a', made, await encodeTrackFile(trackOf({ id: made, segments: [twelve] })));
		await syncNow();
		await ownIsThePart(made);
		// The file was there all the time.
		expect(sends()[0]).toBe(before[0]);
		expect(hike(made).leftPart).toMatchObject({ from: null, to: minute(7), fileId: made });
		for (const { body } of server.hikePuts) expect(JSON.stringify(body)).not.toContain('leftPart');
	});

	it('its own file goes up once where it never had', async () => {
		const { made, before } = await ownOfTrimmed();
		await applyServerHike({ ...hike('own'), line: { ...hike('own').line!, uploaded: false, untaken: undefined } });
		await syncNow();
		await ownIsThePart(made);
		expect(sends()[0]).toBe(before[0] + 1);
	});

	it('a file that storage has lost goes up again, once, with the marks', async () => {
		const { made, before } = await ownOfTrimmed();
		const start = Date.now();
		const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
		await syncNow();
		expect(server.hike('own')!.line).toBeNull();
		clock.mockReturnValue(start + 5 * 60_000);
		await syncNow();
		await ownIsThePart(made);
		expect(sends()[0]).toBe(before[0] + 1);
	});

	/** This phone with the made hike's line gone, its marks heard of or not yet, and the hiker's own hike with that line. */
	async function ownOf(own: string, { its, made, heard = false }: { its?: PartEnds; made: PartEnds; heard?: boolean }): Promise<{ id: string; puts: () => HikeWrite[] }> {
		const { id } = await walk();
		await syncNow();
		const whole = hike(id);
		await applyServerHike({ ...whole, line: null, visible: false });
		await applyServerHike({ ...whole, id: own, title: 'Mine', pending: true, line: { ...whole.line!, untaken: true } });
		if (its) await movePart(own, its);
		// On another phone, later.
		const mine = hike(own);
		await applyServerHike({ ...mine, line: null, pending: false });
		await applyServerHike(whole);
		await movePart(id, made);
		await syncNow();
		server.putHike('user-a', id, theirs(id, { lineRemoved: true }));
		server.putFile('user-a', id, await encodeTrackFile(trackOf({ id, segments: [twelve] })));
		await applyServerHike({ ...whole, line: null, visible: false });
		await putPoints({ id, segments: [twelve], marks: [] });
		if (heard) {
			await applyServerHike({ ...hike(own), deleted: true });
			await setMeta('syncCursor:user-a', 0);
			await syncNow();
			expect(hike(id).leftPart).toMatchObject({ ...made, fileId: id });
			await putPoints({ id, segments: [twelve], marks: [] });
		}
		await applyServerHike(mine);
		server.hikePuts.length = 0;
		return { id, puts: () => server.hikePuts.filter((x) => x.id === own).map((x) => x.body) };
	}
	const to = (n: number, from: number | null = null): PartEnds => ({ from: from === null ? null : minute(from), to: minute(n) });

	it.each<[string, boolean, PartEnds, PartEnds, [number, number], boolean]>([
		['wider', false, to(5), to(7), [0, 5], false], ['wider, known before', true, to(5), to(7), [0, 5], false],
		['narrower', false, to(9), to(7), [0, 7], true], ['narrower on one side and wider on the other', false, to(9, 3), to(7), [3, 7], false],
		['narrower at the start alone', true, to(7), to(9, 2), [2, 7], false]
	])('later marks left by the hike made for the recording never widen a hike that has that: %s', async (_, heard, its, made, [first, last], asTheirs) => {
		const { id, puts } = await ownOf('own', { its, made, heard });
		await syncNow();
		isOf(server.hike('own')!, first, last);
		hereIs(id, first, last, 'own');
		// Nor is more of it ever sent than it had.
		for (const { line } of puts()) expect(Math.max(...line!.line!.flat().map(([, lat]) => lat))).toBeLessThanOrEqual(twelve[(its.to! - T) / 60_000][1]);
		// The account gives the line only with the marks left, or later ones.
		expect(Date.parse(server.hike('own')!.line!.part!.movedAt) - Date.parse(server.hike(id)!.part!.movedAt)).toBe(asTheirs ? 0 : 1);
		expect(hike('own')).toMatchObject({ pending: false, line: { uploaded: true } });
		const done = sends();
		await aDayOfRuns(120);
		expect(sends()).toEqual(done);
	});

	it('a hike the account has with its part is no wider there when its file goes up again', async () => {
		const { id } = await walk();
		await syncNow();
		const [whole, there] = [hike(id), server.hike(id)!];
		await applyServerHike({ ...whole, line: null, visible: false });
		await applyServerHike({ ...whole, id: 'own', title: 'Mine', pending: true, line: { ...whole.line!, untaken: true } });
		await movePart('own', to(5));
		await syncNow();
		isOf(server.hike('own')!, 0, 5);
		// Trimmed on a phone that had not heard, later and wider: the hike with the line stays as it is (rule 9).
		const inside = twelve.slice(0, 8);
		const { distanceM, ascentM, movingS, bbox } = measure({ segments: [inside] });
		const { revision: _r, mapPictureCurrent: _m, id: _i, part: _p, ...rest } = there;
		server.putHike('user-a', id, { ...rest, distanceM, ascentM, movingS, finishedAt: iso(minute(7)), line: {
			...there.line!, endedAt: iso(minute(7)), bbox: [...bbox], line: [inside.map((p) => [p[0], p[1]])], part: { from: null, to: iso(minute(7)), movedAt: later }
		} } as HikeWrite);
		isOf(server.hike('own')!, 0, 5);
		await syncNow();
		expect(hike(id).leftPart).toMatchObject({ to: minute(7), fileId: id });
		// As when the map's heights are written into it.
		await applyServerHike({ ...hike('own'), line: { ...hike('own').line!, uploaded: false } });
		await syncNow();
		isOf(server.hike('own')!, 0, 5);
		hereIs(id, 0, 5, 'own');
	});

	it.each([[5, 'narrower'], [9, 'wider']])('marks set here after those left were heard of stay as they are: to %s, %s', async (last) => {
		const { id } = await ownOf('own', { made: to(7), heard: true });
		await movePart('own', to(last));
		const { movedAt } = hike('own').line!.part!;
		await syncNow();
		isOf(server.hike('own')!, 0, last);
		hereIs(id, 0, last, 'own');
		expect(Date.parse(server.hike('own')!.line!.part!.movedAt)).toBe(movedAt);
	});

	// Changed in the fourth fix round: it was one send, made with the marks before the account was asked. Marks left are now
	// heeded only for a hike the account has just answered without its line, or a stale phone could undo a narrower trim of a
	// hike the account has with its line. So the hike goes as it is first, and the account takes nothing of that.
	it('marks left that are known before a run go with the hike once the account has answered without its line, and its figures are those of the points here', async () => {
		const { id, puts } = await ownOf('own', { made: to(7), heard: true });
		await applyServerHike({ ...hike(id), distanceM: 5, ascentM: 5, movingS: 5 });
		await syncNow();
		expect(puts()).toHaveLength(2);
		expect(puts()[0].line).not.toHaveProperty('part.movedAt');
		isOf(puts()[1], 0, 7);
		isOf(server.hike('own')!, 0, 7);
		expect(hike('own').measuredOn).toBe(3);
	});

	it('marks left by a line of another file are not for this one', async () => {
		const { id } = await ownOf('own', { its: to(9), made: to(7), heard: true });
		await applyServerHike({ ...hike(id), leftPart: { ...hike(id).leftPart!, fileId: 'other' } });
		await syncNow();
		for (const { body } of server.hikePuts.filter((x) => x.id === 'own')) isOf(body, 0, 9);
		expect(hike('own').line!.part).toMatchObject(to(9));
		expect(server.hike('own')!.line).toBeNull();
	});

	/** What another phone sends of a hike that it has cut to these of the twelve points. */
	function cutThere(id: string, first: number, last: number, movedAt: string, fileId = id): HikeWrite {
		const inside = twelve.slice(first, last + 1);
		const { distanceM, ascentM, movingS, bbox } = measure({ segments: [inside] });
		const { revision: _r, mapPictureCurrent: _m, id: _i, part: _p, line: _l, ...rest } = server.hike(id)!;
		return { ...rest, updatedAt: later, distanceM, ascentM, movingS, startedAt: iso(minute(first)), finishedAt: iso(minute(last)), line: {
			fileId, source: 'RECORDED', startedAt: iso(minute(first)), endedAt: iso(minute(last)), bbox: [...bbox], line: [inside.map((p) => [p[0], p[1]])],
			part: { from: first ? iso(minute(first)) : null, to: last < 11 ? iso(minute(last)) : null, movedAt }
		} } as HikeWrite;
	}
	/** Every line sent of the hike is inside these of the twelve points. */
	function sentInside(id: string, first: number, last: number) {
		const lines = server.hikePuts.filter((x) => x.id === id).flatMap((x) => x.body.line?.line ?? []);
		for (const [, lat] of lines.flat()) {
			expect(lat).toBeGreaterThanOrEqual(twelve[first][1]);
			expect(lat).toBeLessThanOrEqual(twelve[last][1]);
		}
	}
	const settled = () => {
		expect(hike('own')).toMatchObject({ pending: false, line: { uploaded: true } });
		for (const k of ['partWaiting', 'untaken', 'refused']) expect(hike('own').line).not.toHaveProperty(k);
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0, errorCount: 0 });
	};

	it.each<[string, number]>([['goes up', 200], ['cannot go up yet', 500]])('a narrower trim of the hike made on another phone is not undone when its file is to go up again, though marks were left later: it %s', async (_, storage) => {
		const { id } = await walk();
		await syncNow();
		const whole = hike(id);
		await applyServerHike({ ...whole, line: null, visible: false });
		await applyServerHike({ ...whole, id: 'own', title: 'Mine', pending: true, line: { ...whole.line!, untaken: true } });
		await movePart('own', to(5));
		await syncNow();
		isOf(server.hike('own')!, 0, 5);
		// The made hike is marked later, and wider, on a phone that had not heard (rules 9 and 10).
		server.putHike('user-a', id, cutThere(id, 0, 7, later));
		await syncNow();
		expect(hike(id).leftPart).toMatchObject({ to: minute(7), fileId: id });
		// On another phone, at a time between the two.
		server.putHike('user-a', 'own', cutThere('own', 0, 3, '2026-11-18T12:30:00.000Z', id));
		expect(server.hike('own')!.line!.line!.flat()).toHaveLength(4);
		// As when the map's heights are written into it.
		await applyServerHike({ ...hike('own'), line: { ...hike('own').line!, uploaded: false } });
		server.net.r2Put = storage;
		server.hikePuts.length = 0;
		await syncNow();
		expect(server.hike('own')!.line!.line!.flat()).toHaveLength(4);
		isOf(server.hike('own')!, 0, 3);
		// Nor is the trim said again here as if it were later.
		expect(server.hike('own')!.line!.part!.movedAt).toBe('2026-11-18T12:30:00Z');
		for (const { body } of server.hikePuts) expect(body.line?.part?.movedAt ?? '').not.toContain('13:00');
		hereIs(id, 0, 3, 'own');
		if (storage === 200) settled();
		server.net.r2Put = 200;
	});

	/** The hiker's own hike here has the recording, cut to `its`, and the account has not heard; there the hike made for the recording still has its line, cut on another phone since. */
	async function besideGiver(its: PartEnds, [first, last]: [number, number], movedAt = later): Promise<string> {
		const { id } = await walk();
		await syncNow();
		const whole = hike(id);
		await applyServerHike({ ...whole, line: null, visible: false });
		await applyServerHike({ ...whole, id: 'own', title: 'Mine', pending: true, line: { ...whole.line!, untaken: true } });
		await movePart('own', its);
		server.putHike('user-a', id, cutThere(id, first, last, movedAt));
		isOf(server.hike(id)!, first, last);
		server.hikePuts.length = 0;
		return id;
	}

	const earlier = '2026-11-18T11:00:00.000Z';
	it.each<[string, PartEnds, [number, number], [number, number], number, string]>([
		['narrower at the finish', to(5), [0, 7], [0, 5], 1, later],
		['narrower on both sides', to(5, 2), [1, 7], [2, 5], 1, later],
		['narrower on one side and wider on the other', to(9, 3), [0, 7], [3, 7], 2, later],
		['the same, cut here after the other was', to(9, 3), [0, 7], [3, 7], 2, earlier],
		['wider on both sides', to(9, 1), [2, 7], [2, 7], 1, later],
		['wider on both sides, cut here after the other was', to(9, 1), [2, 7], [2, 7], 1, earlier]
	])('a hike that takes the file of one cut on another phone, which has its line still, is no wider than either: %s', async (_, its, giver, [first, last], times, movedAt) => {
		const id = await besideGiver(its, giver, movedAt);
		const [before, cutHere] = [sends(), hike('own').line!.part!.movedAt];
		await syncNow();
		// Said later than both, where it is neither as it was sent first.
		const kept = Date.parse(server.hike('own')!.line!.part!.movedAt);
		if (times === 2) expect(kept).toBe(Math.max(cutHere, Date.parse(movedAt)) + 1);
		else expect(kept).toBeGreaterThanOrEqual(Date.parse(movedAt));
		expect(server.hike('own')!.line!.line!.flat()).toHaveLength(last - first + 1);
		isOf(server.hike('own')!, first, last);
		expect(server.hike(id)).toMatchObject({ line: null, part: { to: iso(minute(giver[1])).replace('.000Z', 'Z') } });
		expect(server.hikePuts.filter((x) => x.id === 'own')).toHaveLength(times);
		// Nothing of it is ever sent that the hiker cut off here.
		sentInside('own', (its.from ?? T) === T ? 0 : (its.from! - T) / 60_000, (its.to! - T) / 60_000);
		await syncNow();
		hereIs(id, first, last, 'own');
		settled();
		expect(server.hikePuts.filter((x) => x.id === 'own')).toHaveLength(times);
		// The file was there all the time.
		expect(sends()[0]).toBe(before[0]);
		const done = sends();
		await aDayOfRuns(120);
		expect(sends()).toEqual(done);
		isOf(server.hike('own')!, first, last);
	});

	it('a wider part cut here by a clock that is fast, which the account takes no line for yet, is the part of the other at once', async () => {
		const id = await besideGiver(to(9, 1), [2, 7], earlier);
		server.net.clock = '2026-11-18T11:30:00.000Z';
		expect(hike('own').line!.part!.movedAt).toBeGreaterThan(Date.parse(server.net.clock));
		await syncNow();
		isOf(server.hike('own')!, 2, 7);
		expect(server.hikePuts.filter((x) => x.id === 'own')).toHaveLength(2);
		sentInside('own', 1, 9);
		await syncNow();
		hereIs(id, 2, 7, 'own');
		settled();
		expect(hike('own').line!.part!.movedAt).toBe(Date.parse(server.hike('own')!.line!.part!.movedAt));
	});

	it('marks here and marks left that have nothing in common: the hike keeps its own, and its file does not go up again', async () => {
		const { id } = await ownOf('own', { its: to(4, 1), made: to(9, 6) });
		const before = sends();
		await syncNow();
		expect(server.hike('own')!.line!.line!.flat()).toHaveLength(4);
		isOf(server.hike('own')!, 1, 4);
		expect(Date.parse(server.hike('own')!.line!.part!.movedAt) - Date.parse(server.hike(id)!.part!.movedAt)).toBe(1);
		hereIs(id, 1, 4, 'own');
		settled();
		sentInside('own', 1, 4);
		expect(sends()[0]).toBe(before[0]);
		const done = sends();
		await aDayOfRuns(60);
		expect(sends()).toEqual(done);
	});

	/** Not on the account, and not tried: the hiker is told why, and all its points stay. */
	async function isLeftHere(id: string): Promise<void> {
		expect(server.hike('own')!.line).toBeNull();
		expect(hike('own').line).toMatchObject({ fileId: id });
		expect(hike('own').line!.refused).toBe(NOTHING_IN_BOTH);
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0, errorCount: 1 });
		expect(get(pointsHere).get(id)!.segments).toEqual([twelve]);
		const done = sends();
		await aDayOfRuns(60);
		expect(sends()).toEqual(done);
		// What else is written in it goes, without the line.
		await updateHike('own', { notes: 'Written since' });
		await syncNow();
		expect(lastBody()).toMatchObject({ notes: 'Written since' });
		expect(lastBody().line).toBeUndefined();
		expect(sends()).toEqual([done[0], done[1] + 1]);
		expect(server.hike('own')).toMatchObject({ notes: 'Written since', line: null });
		expect(hike('own').line!.refused).toBe(NOTHING_IN_BOTH);
	}

	it('marks left that leave nothing of a line with none of its own: the whole is not sent in their place, and its file is tried no more', async () => {
		const { id } = await ownOf('own', { made: to(7), heard: true });
		// As when they are of another recording than this phone takes them for.
		const none = { from: minute(20), to: minute(30) };
		const row = server.hikes.get(id)!;
		row.hike = { ...row.hike, part: { ...row.hike.part!, from: iso(none.from), to: iso(none.to) } };
		await applyServerHike({ ...hike(id), leftPart: { ...hike(id).leftPart!, ...none } });
		const before = sends();
		await syncNow();
		expect(sends()[0]).toBe(before[0]);
		await isLeftHere(id);
		expect(hike('own').line).not.toHaveProperty('part');
		// Once the hiker says where it starts and ends, that is later than the marks left, and goes.
		await movePart('own', to(5));
		await syncNow();
		isOf(server.hike('own')!, 0, 5);
		hereIs(id, 0, 5, 'own');
		settled();
	});

	it('a hike cut here to nothing that the one made for its recording has there gets no line, and its file is tried no more', async () => {
		const id = await besideGiver(to(4, 1), [6, 9]);
		const before = sends();
		await syncNow();
		expect(sends()[0]).toBe(before[0]);
		isOf(server.hike(id)!, 6, 9);
		await isLeftHere(id);
		sentInside('own', 1, 4);
		expect(hike('own')).toMatchObject({ startedAt: iso(minute(1)), finishedAt: iso(minute(4)), line: { part: to(4, 1) } });
		// Moved here to where the two have something in common, it is the narrower of the two on each side.
		await movePart('own', to(8, 1));
		await syncNow();
		await syncNow();
		isOf(server.hike('own')!, 6, 8);
		hereIs(id, 6, 8, 'own');
		settled();
	});

	it('marks left go when the hike is given a line, and do not come back when that goes', async () => {
		const { id } = await ownOf('own', { made: to(7), heard: true });
		const { line, ...rest } = hike('own');
		const made = { ...hike(id), line: { ...line!, uploaded: true, untaken: undefined } };
		expect(made.leftPart).toBeDefined();
		await applyServerHike(made);
		expect(hike(id)).not.toHaveProperty('leftPart');
		await removeLine(id);
		expect(hike(id)).not.toHaveProperty('leftPart');
		// From a file, which is written with all the rest.
		await applyServerHike({ ...rest, line: null, deleted: true });
		await applyServerHike({ ...made, line: null, updatedAt: '2026-11-18T20:00:00.000Z' });
		expect(hike(id).leftPart).toBeDefined();
		await importFile(serialize({ hikes: [made], routeNotes: [], lines: [{ ...trackOf({ id, source: 'recorded', segments: [twelve] }), whole: true } as WholeLine] }), 'merge');
		expect(hike(id).line).toMatchObject({ fileId: id });
		expect(hike(id)).not.toHaveProperty('leftPart');
	});

	it('a hike changed while another takes its marks keeps the change', async () => {
		await ownOf('own', { made: to(7), heard: true });
		const unmarked = hike('own');
		await ownOf('own2', { made: to(7), heard: true });
		let edit: Promise<unknown> | undefined;
		await applyServerHike(unmarked);
		const stop = hikes.subscribe((all) => {
			const [one, two] = ['own', 'own2'].map((x) => all.get(x)?.line?.partWaiting);
			if (!edit && !!one !== !!two) edit = Promise.resolve().then(() => updateHike(one ? 'own2' : 'own', { notes: 'Written meanwhile' }));
		});
		await syncNow();
		stop();
		await edit;
		await syncNow();
		expect([hike('own').notes, hike('own2').notes].sort()).toEqual(['', 'Written meanwhile']);
		expect([server.hike('own')!.notes, server.hike('own2')!.notes].sort()).toEqual(['', 'Written meanwhile']);
	});

	it('a trim from a fast clock whose answer was lost is sent once more, and is then as the account has it', async () => {
		const h = await walk();
		await syncNow();
		server.net.clock = '2026-11-18T12:30:00.000Z';
		setClockForTests(() => '2026-11-19T12:30:00.000Z');
		await movePart(h.id, { from: null, to: minute(7) });
		server.hikePuts.length = 0;
		await whileSending(async () => { throw new TypeError('Failed to fetch'); });
		expect(server.hike(h.id)!.line!.part!.movedAt).toBe('2026-11-18T12:30:00Z');
		expect(hike(h.id)).toMatchObject({ pending: true, line: { partWaiting: true } });
		server.net.clock = '2026-11-18T12:40:00.000Z';
		await syncNow();
		await syncNow();
		expect(server.hikePuts).toHaveLength(2);
		expect(hike(h.id)).toMatchObject({ pending: false, line: { part: { movedAt: Date.parse(server.hike(h.id)!.line!.part!.movedAt) } } });
		expect(hike(h.id).line).not.toHaveProperty('partWaiting');
		isOf(server.hike(h.id)!, 0, 7);
	});

	it('ends hidden here on a newer copy with a part are hidden at its marks', async () => {
		const h = await walk();
		await setSummary(h.id, await wholeSummary(h.id));
		await syncNow();
		const before = hike(h.id);
		await movePart(h.id, { from: null, to: minute(9) });
		await syncNow();
		await applyServerHike(before);
		setClockForTests(() => '2026-11-18T11:00:00.000Z');
		await updateHike(h.id, { hideEnds: true });
		setClockForTests(() => '2026-11-18T14:00:00.000Z');
		await syncNow();
		expect(hike(h.id)).toMatchObject({ hideEnds: true, pending: false });
		const shape = hike(h.id).summary!.shape.flat();
		expect(shape.length).toBeGreaterThan(0);
		// 300 m and more from the mark, and so nowhere near the recording's own end.
		for (const [, lat] of shape) expect(lat).toBeLessThan(twelve[7][1]);
	});

	it('a line removed names its file', async () => {
		const h = await walk();
		await syncNow();
		await removeLine(h.id);
		expect(hike(h.id).removedFile).toBe(h.id);
		await syncNow();
		expect(lastBody()).toMatchObject({ lineRemoved: true, removedFileId: h.id });
		expect(server.hike(h.id)!.line).toBeNull();
		expect(hike(h.id)).not.toHaveProperty('removedFile');
		expect(hike(h.id)).not.toHaveProperty('lineRemoved');
	});

	it('a line removed here does not take away the other that the hike has by now', async () => {
		const h = await walk();
		await syncNow();
		await removeLine(h.id);
		server.putFile('user-a', 'other', await encodeTrackFile(trackOf({ id: 'other', ...climb })));
		server.putHike('user-a', h.id, theirs(h.id, { line: { ...server.hike(h.id)!.line!, fileId: 'other' } }));
		await syncNow();
		expect(server.hike(h.id)!.line!.fileId).toBe('other');
		expect(hike(h.id)).toMatchObject({ pending: false, line: { fileId: 'other' } });
		expect(hike(h.id)).not.toHaveProperty('removedFile');
		expect(hike(h.id)).not.toHaveProperty('lineRemoved');
	});
});

describe('points that nothing here uses', () => {
	const points = (id: string) => ({ id, segments: climb.segments, marks: [] });
	const kept = async () => {
		const ids = (await getAllPoints()).map((p) => p.id).sort();
		expect([...get(pointsHere).keys()].sort()).toEqual(ids);
		return ids;
	};
	/** The next request to this address finds no signal, once `after` have been answered. */
	const cut = (address: RegExp, after: number) => {
		const { fetch: real } = server;
		let asked = 0;
		configureSession({ storage: memoryStorage(), baseUrl: BASE, fetch: (async (...a: Parameters<typeof fetch>) => {
			const url = a[0] instanceof Request ? a[0].url : String(a[0]);
			if (address.test(url) && asked++ === after) throw new TypeError('Failed to fetch');
			return real(...a);
		}) as typeof fetch });
	};
	beforeEach(async () => { await signInAs('a'); });

	it.each([['hikes', /v2\/hikes\?/], ['routes', /v2\/routes\?/]])('stay while a run stops between two pages of %s, and go with the next complete one', async (what, address) => {
		// As a run left them that was cut short before the app was closed.
		await putPoints(points('left'));
		const [a, b] = [await record(), await record()];
		await syncNow();
		await putPoints(points('left'));
		server.setPageSize(1);
		if (what === 'hikes') for (const h of [a, b]) server.putHike('user-a', h.id, theirs(h.id, { deleted: true }));
		else {
			server.putHike('user-a', a.id, theirs(a.id, { deleted: true }));
			for (const id of ['r-1', 'r-2']) {
				server.putFile('user-a', id, await encodeTrackFile(trackOf({ id, ...climb })));
				server.putRoute('user-a', id, { name: id, source: 'IMPORTED', addedAt: later, distanceM: 1, ascentM: null, bbox: null, line: null, terrain: null, updatedAt: later, deleted: false });
			}
		}
		cut(address, 1);
		await signInAs('a');
		await syncNow();
		expect(get(syncState).status).toBe('offline');
		expect(hike(a.id).deleted).toBe(true);
		expect(await kept()).toEqual(['left', a.id, b.id].sort());
		await syncNow();
		expect(get(syncState).status).toBe('idle');
		expect(await kept()).toEqual(what === 'hikes' ? [] : [b.id, 'r-1', 'r-2'].sort());
	});

	it('go though what the account sends has an error elsewhere, but not when the routes could not be read', async () => {
		await putPoints(points('left'));
		server.net.routePullBroken = true;
		await syncNow();
		expect(await kept()).toEqual(['left']);
		server.net.routePullBroken = false;
		server.net.photosBroken = true;
		await syncNow();
		expect(get(syncState).status).toBe('error');
		expect(await kept()).toEqual([]);
	});

	it('are none of a route to follow, of a hike that waits, was refused or has a line only here, or of another person', async () => {
		server.net.verified = false;
		const [route] = await addRoutes([climb]);
		const refused = await record();
		server.refuse.add(refused.id);
		const unsent = await record();
		const waits = await record();
		await updateHike(waits.id, { notes: 'more' });
		await fromAnotherPhone('theirs');
		await putPoints(points('of-b'));
		await replaceAll({ hikes: [...get(hikes).values(), walkOf({ id: 'b', owner: 'user-b', pending: true }, trackOf({ id: 'of-b', owner: 'user-b' }))], routeNotes: [] });
		await putPoints(points('left'));
		server.fail.add(waits.id);
		// That one's failure holds nothing back, and it keeps its points.
		await syncNow();
		expect(await kept()).toEqual([route.id, refused.id, unsent.id, waits.id, 'theirs', 'of-b'].sort());
		server.fail.clear();
		await syncNow();
		expect(await kept()).toEqual([route.id, refused.id, unsent.id, waits.id, 'theirs', 'of-b'].sort());
	});
});

describe('a route to follow in a run', () => {
	it('goes after the hikes and is read after them, before the ticks and photos', async () => {
		await signInAs('a');
		const [r] = await addRoutes([climb]);
		const h = await logHike({ routeId: 'r1', date: null, notes: '' });
		expect(get(syncState)).toMatchObject({ pendingCount: 1, routePendingCount: 1 });
		await syncNow();
		expect(server.log).toEqual([`hike:${h.id}`, `route-upload:${r.id}`, `r2put:${r.id}`, `route:${r.id}`, 'hikes:get', 'routes:get', 'visits:get', 'photos:get']);
		expect(get(ownRouteRecords)).toMatchObject([{ pending: false, uploaded: true }]);
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0, routePendingCount: 0 });
	});
});

describe('an account that has moved on from this version', () => {
	const SAYS = 'This version can no longer sync. Update the app.';
	it.each(['/api/v2/hikes', '/api/v2/routes', '/api/v1/visits', '/api/v1/photos', '/api/v1/reports', '/api/v1/route-notes'])('410 from %s stops the run and says to update', async (path) => {
		await signInAs('a');
		await syncNow();
		expect(get(syncState).message).toBeNull();
		await logHike({ routeId: 'r1', date: null, notes: '' });
		await fileReport({ routeId: 'r1', category: 'FIRE' });
		server.net.gone = [path];
		server.log.length = 0;
		await syncNow();
		expect(get(syncState)).toMatchObject({ status: 'error', message: SAYS });
		if (path === '/api/v2/hikes') expect(server.log).toEqual([]);
		server.net.gone = [];
		await syncNow();
		expect(get(syncState)).toMatchObject({ status: 'idle', message: null });
	});

	it('410 for a line\'s upload stops the run too', async () => {
		await signInAs('a');
		const h = await record();
		server.net.gone = [`/api/v2/hikes/${h.id}/line`];
		await syncNow();
		expect(server.log).toEqual([]);
		expect(get(syncState).message).toBe(SAYS);
		expect(hike(h.id)).toMatchObject({ pending: true, line: { uploaded: false } });
	});
});

describe('what waits for its hike', () => {
	const wipe = (name: string) => new Promise<void>((resolve, reject) => {
		const req = indexedDB.deleteDatabase(name);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
	it('a photo of a hike the account refused is not uploaded, and goes once the hike is accepted', async () => {
		await photos.resetPhotosForTests();
		await wipe('spoorsny-photos');
		await signInAs('a');
		server.net.photoStorage = true;
		const h = await record();
		server.refuse.add(h.id);
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const p = await photos.addPhoto(h.id, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		await syncNow();
		await syncNow();
		expect(hike(h.id)).toMatchObject({ pending: false, syncError: 'That route does not exist.' });
		expect(sent().filter((l) => l.startsWith('photo'))).toEqual([]);
		expect(get(photos.photoRecords)[0]).toMatchObject({ pending: true, uploaded: false });
		expect(get(photos.photoRecords)[0].nextTryAt).toBeUndefined();
		server.refuse.clear();
		await requeueRefused('user-a');
		await syncNow();
		expect(sent().filter((l) => l.startsWith('photo'))).toEqual([`photo-upload:${p.id}`, `photo:${p.id}`]);
		expect(get(photos.photoRecords)[0]).toMatchObject({ pending: false, uploaded: true });
	});
	it.each([['its line', false], ['no room for its line', true]])('a photo, a tick and a report go in the run that sends the hike, with %s', async (_, full) => {
		await photos.resetPhotosForTests();
		await wipe('spoorsny-photos');
		await visits.resetVisitsForTests();
		await wipe('spoorsny-visits');
		await signInAs('a');
		server.net.photoStorage = true;
		if (full) server.net.quota = 10;
		server.net.down = true;
		const h = await record();
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const p = await photos.addPhoto(h.id, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		const v = await visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: '2019', description: '', visibility: 'FRIENDS' });
		const report = await fileReport({ routeId: 'r1', category: 'FIRE', hikeId: h.id });
		await syncNow();
		server.net.down = false;
		await syncNow();
		const order = sent().filter((l) => /^(hike|visit|photo|report)/.test(l));
		expect(order).toEqual([`hike:${h.id}`, `visit:${v.id}`, `photo-upload:${p.id}`, `photo:${p.id}`, `report:${report}`]);
		expect(await getOutboxFor('user-a')).toEqual([]);
		expect(get(photos.photoRecords)[0]).toMatchObject({ pending: false, uploaded: true });
		expect(get(syncState)).toMatchObject({ status: 'idle', photoPendingCount: 0, visitPendingCount: 0 });
	});
});
