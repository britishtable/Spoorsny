import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { requeueRefused, syncNow, startSync as realStartSync, syncState } from './sync';
import * as photos from '$lib/photos/store';
import * as visits from '$lib/visits/store';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { addRoutes, ownRouteRecords } from '$lib/library/routes';
import { clearLibrary, seed, walkOf } from '$lib/library/seed-fixtures';
import { configureSession, signIn, signOut, type TokenStorage, type StoredSession } from '$lib/account/session';
import { hikes, replaceAll, logHike, updateHike, setClockForTests } from '$lib/journal/store';
import { getMeta, setMeta, getOutboxFor, resetDbForTests } from '$lib/journal/db';
import { fileReport, answerReport, pendingOutbox, hydrateOutbox } from '$lib/reports/outbox';
import type { Hike } from '$lib/data/types';

const BASE = 'http://srv';
const USERS: Record<string, { id: string; displayName: string; initials: string }> = {
	a: { id: 'user-a', displayName: 'Anele', initials: 'A' },
	b: { id: 'user-b', displayName: 'Bongi', initials: 'B' }
};

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The account, as far as a run speaks to it. */
function fakeServer() {
	/** Every request for hikes or lines, at the old addresses or the new: "PUT /hikes/<id>". */
	const ofHikes: string[] = [];
	/** Every write in arrival order: "report:<id>" or "confirm:<reportId>". */
	const log: string[] = [];
	const reportPuts: { user: string; id: string; body: unknown }[] = [];
	const confirms: { user: string; reportId: string; answer: string }[] = [];
	const gets: string[] = [];
	const net = { down: false, photosBroken: false, logPhotoPulls: false, visitsBroken: false };
	let gate: Promise<void> | null = null;
	const held = { count: 0 };

	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		if (net.down) throw new TypeError('Failed to fetch');
		const url = new URL(req.url);
		const p = url.pathname;
		if (p === '/api/v1/auth/login') {
			const { email } = await req.json();
			const key = String(email)[0];
			return json({ accessToken: `tok-${key}`, accessExpiresAt: new Date(Date.now() + 24 * 3600_000).toISOString(), refreshToken: `r-${key}` });
		}
		if (p === '/api/v1/auth/logout') return new Response(null, { status: 204 });
		const key = (req.headers.get('Authorization') ?? '').replace('Bearer tok-', '');
		const user = USERS[key];
		if (!user) return json({ detail: 'Sign in again.' }, 401);
		if (p === '/api/v1/me') return json({ ...user, role: 'USER' });
		if (gate) { held.count++; await gate; }
		const c = p.match(/^\/api\/v1\/reports\/([^/]+)\/confirmation$/);
		if (c && req.method === 'PUT') {
			const { answer } = await req.json();
			confirms.push({ user: user.id, reportId: c[1], answer });
			log.push(`confirm:${c[1]}`);
			if (c[1] === 'held') return json({ title: 'Not Found', status: 404, detail: 'No such report.' }, 404);
			if (c[1] === 'inactive') return json({ title: 'Conflict', status: 409, detail: 'This report is no longer active.' }, 409);
			return json({ id: c[1] });
		}
		const r = p.match(/^\/api\/v1\/reports\/([^/]+)$/);
		if (r && req.method === 'PUT') {
			const body = await req.json();
			reportPuts.push({ user: user.id, id: r[1], body });
			log.push(`report:${r[1]}`);
			if (body.routeId === 'bad') return json({ title: 'Bad Request', status: 400, detail: 'That route does not exist.' }, 400);
			if (body.routeId === 'taken') return json({ title: 'Conflict', status: 409, detail: 'This report id is already in use.' }, 409);
			return json({ id: r[1], ...body, held: true });
		}
		if (/^\/api\/v1\/(me\/)?(hikes|tracks|walks|routes)(\/|$)/.test(p)) {
			ofHikes.push(`${req.method} ${p.replace('/api/v1', '')}`);
			return json({ detail: 'Update Spoorsny.' }, 410);
		}
		// Photos only as far as the order of a run: their own tests (photos/sync.test.ts) cover the rest.
		const ph = p.match(/^\/api\/v1\/photos\/([^/]+)\/upload$/);
		if (ph && req.method === 'POST') {
			log.push(`photo-upload:${ph[1]}`);
			return json({ detail: 'Storage is down' }, 503);
		}
		if (p === '/api/v1/photos' && req.method === 'GET') {
			if (net.logPhotoPulls) log.push('photos:get');
			if (net.photosBroken) return json({});
			return json({ photos: [], next: Number(url.searchParams.get('since') ?? 0), hasMore: false });
		}
		// Visits only as far as the order of a run: their own tests (visits/sync.test.ts) cover the rest.
		const vm = p.match(/^\/api\/v1\/visits\/([^/]+)$/);
		if (vm && req.method === 'PUT') {
			log.push(`visit:${vm[1]}`);
			if (net.visitsBroken) return json({ detail: 'Broken' }, 500);
			const w = await req.json();
			return json({ id: vm[1], landmarkId: w.landmarkId, hikeId: null, visitedOn: w.visitedOn ?? null, description: w.description ?? '',
				visibility: w.visibility ?? 'FRIENDS', updatedAt: w.updatedAt, deleted: w.deleted, revision: 1 });
		}
		if (p === '/api/v1/visits' && req.method === 'GET') {
			gets.push(user.id);
			if (net.logPhotoPulls) log.push('visits:get');
			return json({ visits: [], next: Number(url.searchParams.get('since') ?? 0), hasMore: false });
		}
		if (/^\/api\/v1\/(me\/)?route-notes/.test(p)) {
			if (req.method === 'PUT') log.push('notes');
			else return json({ notes: [], next: 0, hasMore: false });
		}
		return json({ detail: 'Not found' }, 404);
	}) as typeof fetch;

	return {
		f, ofHikes, gets, net, held, log, reportPuts, confirms,
		hold() { let open!: () => void; gate = new Promise((r) => { open = () => { gate = null; r(); }; }); return open; }
	};
}

function memoryStorage(): TokenStorage {
	let v: StoredSession | null = null;
	return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
}

const local = (id: string, over: Partial<Hike> = {}): Hike => walkOf({ id, routeId: 'r1', title: '', date: '2026-07-21', notes: '', pending: true, ...over });

const teardowns: (() => void)[] = [];
function startSync(): () => void {
	const stop = realStartSync();
	teardowns.push(stop);
	return stop;
}

let online = true;
let tick = 0;
let server: ReturnType<typeof fakeServer>;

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
	await clearLibrary();
	await setMeta('syncCursor:user-a', 7);
	server = fakeServer();
	configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
});

afterEach(async () => {
	for (const stop of teardowns.splice(0)) stop();
	await syncNow();
	setClockForTests(null);
	vi.useRealTimers();
});

describe('hikes and routes to follow, which do not sync', () => {
	it('nothing of a hike, its line or a route is asked for or sent, whatever happens to them, and the rest still syncs', async () => {
		await signInAs('a');
		await seed([hikeOf({ id: 'h1', trackId: 't1', owner: 'user-a', pending: true }), hikeOf({ id: 'gone', owner: 'user-a', deleted: true, pending: true })], [trackOf({ id: 't1', owner: 'user-a', pending: true })]);
		const stop = startSync();
		await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		await updateHike('h1', { notes: 'windy' });
		await addRoutes([{ name: 'Plan', segments: [[[18.4, -33.9, null, null], [18.41, -33.9, null, null]]], marks: [] }]);
		await replaceAll({ hikes: [...get(hikes).values()], routeNotes: [{ routeId: 'r1', notes: 'gate', updatedAt: '2026-12-01T00:00:00.000Z', owner: 'user-a', pending: true }] });
		const v = await visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: '2019', description: '', visibility: 'FRIENDS' });
		const report = await fileReport({ routeId: 'r1', category: 'FIRE' });
		await syncNow();
		await syncNow();
		stop();
		expect(server.ofHikes).toEqual([]);
		expect(server.log).toEqual(expect.arrayContaining([`visit:${v.id}`, `report:${report}`, 'notes']));
		// Theirs wait as they were, for when they sync again.
		expect([...get(hikes).values()].map((h) => h.pending)).toEqual([true, true, true]);
		expect(get(ownRouteRecords)).toMatchObject([{ pending: true, uploaded: false }]);
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 2, routePendingCount: 1, errorCount: 0, routeErrorCount: 0 });
		expect(await getMeta('syncCursor:user-a')).toBe(7);
	});

	it('one the server refused before is not tried again on sign-in: nothing would answer', async () => {
		await replaceAll({ hikes: [local('bad', { owner: 'user-a', pending: false, syncError: 'No.' })], routeNotes: [] });
		await requeueRefused('user-a');
		expect(get(hikes).get('bad')).toMatchObject({ pending: false, syncError: 'No.' });
	});
});

describe('sync engine', () => {
	it("sync state is per user: B never sees A's last-synced time or status", async () => {
		await signInAs('a');
		await syncNow();
		expect(get(syncState).lastSyncedAt).not.toBeNull();
		server.net.down = true;
		await syncNow();
		expect(get(syncState).status).toBe('offline');
		server.net.down = false;
		await signOut();
		await signInAs('b');
		expect(get(syncState)).toMatchObject({ status: 'idle', lastSyncedAt: null });
	});

	it('a pending hike of another user is not counted as the viewer’s', async () => {
		await replaceAll({ hikes: [local('theirs', { owner: 'user-a', pending: true })], routeNotes: [] });
		await signInAs('b');
		await syncNow();
		expect(get(syncState).pendingCount).toBe(0);
	});

	it('concurrent triggers run one sync then one follow-up', async () => {
		await signInAs('a');
		const open = server.hold();
		const first = syncNow();
		const others = [syncNow(), syncNow(), syncNow()];
		open();
		await Promise.all([first, ...others]);
		expect(server.gets).toHaveLength(2);
	});

	it('signed out: no requests, status off', async () => {
		await replaceAll({ hikes: [local('h1')], routeNotes: [] });
		const stop = startSync();
		await syncNow();
		window.dispatchEvent(new Event('online'));
		await syncNow();
		expect(server.ofHikes).toEqual([]);
		expect(server.gets).toHaveLength(0);
		expect(get(syncState).status).toBe('off');
		stop();
	});

	it('signing in starts a sync', async () => {
		const stop = startSync();
		await signInAs('a');
		await vi.waitFor(() => expect(server.gets).toEqual(['user-a']));
		await syncNow();
		stop();
	});

	it('a local write syncs after a 2 s debounce', async () => {
		await signInAs('a');
		await syncNow();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const stop = startSync();
		await syncNow(); // the sign-in trigger's run
		const before = server.gets.length;
		await logHike({ routeId: 'r1', date: null, notes: 'a' });
		await logHike({ routeId: 'r1', date: null, notes: 'b' });
		await vi.advanceTimersByTimeAsync(1999);
		expect(server.gets).toHaveLength(before);
		await vi.advanceTimersByTimeAsync(1);
		await vi.waitFor(() => expect(server.gets).toHaveLength(before + 1));
		await syncNow();
		stop();
	});

	it('visible again triggers a sync', async () => {
		await signInAs('a');
		const stop = startSync();
		await syncNow();
		const before = server.gets.length;
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => expect(server.gets).toHaveLength(before + 1));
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

	it('a photo waits for its hike, which is not sent, and the hike of one before it holds nothing back', async () => {
		await signInAs('a');
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const add = (hike: string) => photos.addPhoto(hike, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		const waiting = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		await add(waiting.id);
		// The account has this one from before hikes stopped syncing.
		await replaceAll({ hikes: [...get(hikes).values(), local('sent', { owner: 'user-a', pending: false })], routeNotes: [] });
		const p = await add('sent');
		server.net.logPhotoPulls = true;
		await syncNow();
		expect(server.log.filter((x) => x.startsWith('photo'))).toEqual([`photo-upload:${p.id}`, 'photos:get']);
		expect(get(syncState)).toMatchObject({ photoPendingCount: 2, photoErrorCount: 0 });
	});

	it('photo failure still lets places sync and ends in error', async () => {
		await signInAs('a');
		server.net.photosBroken = true;
		await syncNow();
		expect(server.gets).toEqual(['user-a']);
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

	it('runOnce order puts visits before photos', async () => {
		await signInAs('a');
		await syncNow();
		const v = await tickPlace();
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const p = await photos.addPhoto({ visitId: v.id }, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		server.log.length = 0;
		server.net.logPhotoPulls = true;
		await syncNow();
		const at = (entry: string) => server.log.indexOf(entry);
		expect(at(`visit:${v.id}`)).toBeGreaterThanOrEqual(0);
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

	it('visit failure still lets photos sync and ends in error', async () => {
		await signInAs('a');
		server.net.visitsBroken = true;
		server.net.logPhotoPulls = true;
		const v = await tickPlace();
		await syncNow();
		expect(server.log).toContain('photos:get');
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
	it('outbox flushes oldest first', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		await replaceAll({ hikes: [local('sent', { owner: 'user-a', pending: false })], routeNotes: [] });
		const first = await fileReport({ routeId: 'r1', category: 'OBSTRUCTION', hikeId: 'sent' });
		await answerReport('rep-9', 'STILL_THERE');
		const second = await fileReport({ routeId: 'r1', category: 'WATER', hikeId: 'sent' });
		await syncNow();
		expect(server.log).toEqual([]);
		expect(get(pendingOutbox)).toHaveLength(3);
		online = true;
		server.net.down = false;
		await syncNow();
		expect(server.log).toEqual([`report:${first}`, 'confirm:rep-9', `report:${second}`]);
		expect(server.reportPuts[0]).toMatchObject({ user: 'user-a', body: { routeId: 'r1', category: 'OBSTRUCTION', hikeId: 'sent' } });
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
		expect(server.log).toEqual([`report:${bad}`, 'confirm:held', `report:${good}`]);
		const left = await getOutboxFor('user-a');
		expect(left.map((i) => i.id).sort()).toEqual([bad, 'held:user-a'].sort());
		expect(left.find((i) => i.id === bad)).toMatchObject({ error: 'That route does not exist.', body: { note: 'keep me' } });
		expect(left.find((i) => i.id === 'held:user-a')).toMatchObject({ error: 'No such report.' });
		expect(get(pendingOutbox).every((i) => i.error)).toBe(true);
		// Never retried blindly.
		await syncNow();
		expect(server.log).toHaveLength(3);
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
		expect(server.log).toEqual(['confirm:inactive', `report:${taken}`]);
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
		expect(server.log).toEqual([]);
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

	it('a report on a hike that is not sent waits for it, and holds nothing else back', async () => {
		await signInAs('a');
		const hike = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		const waits = await fileReport({ routeId: 'r1', category: 'FIRE', hikeId: hike.id });
		const goes = await fileReport({ routeId: 'r1', category: 'WATER' });
		await syncNow();
		expect(server.reportPuts.map((p) => p.id)).toEqual([goes]);
		expect(await getOutboxFor('user-a')).toMatchObject([{ id: waits }]);
		expect((await getOutboxFor('user-a'))[0].error).toBeUndefined();
		expect(get(syncState).status).toBe('idle');
	});
});
