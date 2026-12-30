import { render, screen } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { requeueRefused, syncNow, startSync as realStartSync, syncState } from './sync';
import * as figures from './figures';
import * as journalDb from '$lib/journal/db';
import * as photos from '$lib/photos/store';
import * as visits from '$lib/visits/store';
import * as tracks from '$lib/tracks/store';
import { trackOf } from '$lib/library/fixtures';
import { configureSession, signIn, signOut, type TokenStorage, type StoredSession } from '$lib/account/session';
import { hikes, visibleHikes, replaceAll, logHike, updateHike, setReview, setSummary, setClockForTests, visibilityOf, hydrate } from '$lib/journal/store';
import { getMeta, setMeta, getOutboxFor, resetDbForTests } from '$lib/journal/db';
import { fileReport, answerReport, pendingOutbox, hydrateOutbox } from '$lib/reports/outbox';
import { serialize, parse, exportableHikes } from '$lib/journal/io';
import type { Hike } from '$lib/data/types';
import type { HikeSummary } from '$lib/hike/summary';
import type { components } from '$lib/api/schema';
import HikeLog from '$lib/components/HikeLog.svelte';

type ServerHike = components['schemas']['Hike'];
type HikeWrite = components['schemas']['HikeWrite'];

const BASE = 'http://srv';
const USERS: Record<string, { id: string; displayName: string; initials: string }> = {
	a: { id: 'user-a', displayName: 'Anele', initials: 'A' },
	b: { id: 'user-b', displayName: 'Bongi', initials: 'B' }
};

/** Spring serialises an Instant without trailing zero millis; the app must not string-compare. */
const instant = (iso: string) => new Date(iso).toISOString().replace('.000Z', 'Z');
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** In-memory server applying the Task 2 rules. */
function fakeServer() {
	const rows = new Map<string, { owner: string; hike: ServerHike }>();
	let revision = 0;
	const puts: { user: string; id: string; body: HikeWrite }[] = [];
	/** Every write in arrival order: "hike:<id>", "report:<id>" or "confirm:<reportId>". */
	const log: string[] = [];
	const reportPuts: { user: string; id: string; body: unknown }[] = [];
	const confirms: { user: string; reportId: string; answer: string }[] = [];
	/** Hike ids the server refuses with a 400, as if their content were invalid. */
	const refuse = new Set<string>();
	const gets: { user: string; since: number }[] = [];
	const net = { down: false, photosBroken: false, logPhotoPulls: false, visitsBroken: false, hikePullBroken: false, trackPullDown: false };
	let gate: Promise<void> | null = null;
	const held = { count: 0 };
	let pageSize = 50;
	/** A server from before summaries: it ignores the field and never sends it. */
	const forgets = { summaries: false, confirming: false, routeFirst: false };

	/** Jackson's default inclusion writes an absent leg as null, so the fake does too. */
	const jacksonPlan = (p: HikeWrite['plan']) =>
		(p ? { approach: p.approach ?? null, main: p.main ?? null, exit: p.exit ?? null, reversed: p.reversed } : null) as ServerHike['plan'];

	function store(owner: string, id: string, w: HikeWrite): ServerHike {
		const hike: ServerHike = {
			id, routeId: w.routeId ?? null, title: w.title ?? '', description: w.description ?? '',
			// Hidden ends stay hidden unless the hiker chose to show them.
			hideEnds: (w.hideEnds ?? false) || (rows.get(id)?.hike.hideEnds === true && w.showEndsChosen !== true), trackId: w.trackId ?? null,
			date: w.date ?? null, notes: w.notes, visibility: w.visibility,
			notesVisibility: 'PRIVATE', plan: jacksonPlan(w.plan), startedAt: w.startedAt ?? null,
			finishedAt: w.finishedAt ?? null, updatedAt: instant(w.updatedAt), deleted: w.deleted,
			shareConfirmed: (forgets.confirming ? undefined : (w.shareConfirmed ?? false)) as boolean,
			// A write without a summary keeps the stored one. Jackson writes none as null.
			summary: forgets.summaries ? undefined : (w.summary ?? rows.get(id)?.hike.summary ?? null),
			// A write that does not say keeps the stored one; a server from before says nothing.
			...(forgets.routeFirst || (w.routeFirst ?? rows.get(id)?.hike.routeFirst) === undefined ? {} : { routeFirst: w.routeFirst ?? rows.get(id)!.hike.routeFirst }),
			revision: ++revision, review: w.review ?? null
		};
		rows.set(id, { owner, hike });
		return hike;
	}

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
		const m = p.match(/^\/api\/v1\/hikes\/(.+)$/);
		if (m && req.method === 'PUT') {
			const id = m[1];
			const body = (await req.json()) as HikeWrite;
			puts.push({ user: user.id, id, body });
			log.push(`hike:${id}`);
			if (body.routeId === 'bad' || refuse.has(id)) return json({ title: 'Bad Request', status: 400, detail: 'That route does not exist.' }, 400);
			const existing = rows.get(id);
			if (existing && existing.owner !== user.id) return json({ detail: 'Not yours.' }, 409);
			if (existing?.hike.deleted) return json(existing.hike);
			if (!existing || body.deleted || Date.parse(body.updatedAt) >= Date.parse(existing.hike.updatedAt)) {
				return json(store(user.id, id, body));
			}
			return json(existing.hike);
		}
		if (p === '/api/v1/hikes' && req.method === 'GET') {
			const since = Number(url.searchParams.get('since') ?? 0);
			gets.push({ user: user.id, since });
			if (net.hikePullBroken) return json({ detail: 'Broken' }, 500);
			const mine = [...rows.values()]
				.filter((r) => r.owner === user.id && r.hike.revision > since)
				.map((r) => r.hike)
				.sort((x, y) => x.revision - y.revision);
			const page = mine.slice(0, pageSize);
			const next = page.length ? page[page.length - 1].revision : since;
			return json({ hikes: page, next, hasMore: mine.length > page.length });
		}
		// No tracks on this server: the tracks' own tests (tracks/sync.test.ts) cover them.
		if (p === '/api/v1/tracks' && req.method === 'GET') {
			if (net.trackPullDown) throw new TypeError('Failed to fetch');
			return json({ tracks: [], next: Number(url.searchParams.get('since') ?? 0), hasMore: false });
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
			if (net.logPhotoPulls) log.push('visits:get');
			return json({ visits: [], next: Number(url.searchParams.get('since') ?? 0), hasMore: false });
		}
		return json({ detail: 'Not found' }, 404);
	}) as typeof fetch;

	return {
		f, rows, puts, gets, net, store, held, log, reportPuts, confirms, refuse, forgets,
		setPageSize(n: number) { pageSize = n; },
		hold() { let open!: () => void; gate = new Promise((r) => { open = () => { gate = null; r(); }; }); return open; }
	};
}

function memoryStorage(): TokenStorage {
	let v: StoredSession | null = null;
	return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
}

function local(id: string, over: Partial<Hike> = {}): Hike {
	return {
		id, routeId: 'r1', title: '', description: '', hideEnds: false, trackId: null,
		date: '2026-07-21', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
		startedAt: null, finishedAt: null, updatedAt: '2026-11-18T10:00:00.000Z', deleted: false,
		owner: null, pending: true, ...over
	};
}
function write(h: Partial<HikeWrite> = {}): HikeWrite {
	return {
		routeId: 'r1', title: '', description: '', hideEnds: false, trackId: null,
		date: '2026-07-21', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
		startedAt: null, finishedAt: null, updatedAt: '2026-11-18T10:00:00.000Z', deleted: false, plan: null, review: null, shareConfirmed: false, ...h
	};
}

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
	await replaceAll({ hikes: [], routeNotes: [] });
	await setMeta('syncCursor:user-a', 0);
	await setMeta('syncCursor:user-b', 0);
	server = fakeServer();
	configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
});

afterEach(async () => {
	for (const stop of teardowns.splice(0)) stop();
	await syncNow();
	setClockForTests(null);
	vi.useRealTimers();
});

describe('sync engine', () => {
	it('pushes pending hikes and clears pending', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { notes: 'windy', syncError: undefined })], routeNotes: [] });
		await syncNow();
		expect(server.puts).toHaveLength(1);
		// The body is HikeWrite only: no owner, pending or syncError.
		expect(server.puts[0].body).toEqual(write({ notes: 'windy' }));
		const h = get(hikes).get('h1')!;
		expect(h).toMatchObject({ pending: false, owner: 'user-a', notes: 'windy' });
		expect(h).not.toHaveProperty('revision');
		expect(h).not.toHaveProperty('syncError');
		expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0 });
		expect(get(syncState).lastSyncedAt).not.toBeNull();
	});

	it('sync round-trips a hike with no route and a trackId', async () => {
		await signInAs('a');
		const fields = { routeId: null, title: 'Kloof walk', description: 'Up the stream', hideEnds: true, trackId: 't-1' };
		await replaceAll({ hikes: [local('h1', fields)], routeNotes: [] });
		await syncNow();
		expect(server.puts[0].body).toEqual(write(fields));
		expect(get(hikes).get('h1')).toMatchObject({ ...fields, pending: false, owner: 'user-a' });
		// And back from the server onto a phone that never had it.
		server.store('user-a', 'h2', write({ ...fields, title: 'Second', updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(get(hikes).get('h2')).toMatchObject({ ...fields, title: 'Second', pending: false });
	});

	it("keeps whether the server has a hike's map picture, and leaves it unknown when the server does not say", async () => {
		await signInAs('a');
		server.store('user-a', 'h1', write({}));
		server.rows.get('h1')!.hike.mapPictureCurrent = false;
		server.store('user-a', 'h2', write({}));
		await syncNow();
		expect(get(hikes).get('h1')!.mapPictureCurrent).toBe(false);
		expect(get(hikes).get('h2')).not.toHaveProperty('mapPictureCurrent');
		// It never goes back up.
		await updateHike('h1', { notes: 'windy' });
		await syncNow();
		expect(server.puts.at(-1)!.body).not.toHaveProperty('mapPictureCurrent');
	});

	it('that the route leads goes to the account and comes back, and is left out while this phone has not been told', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', {})], routeNotes: [] });
		await syncNow();
		expect(server.puts.at(-1)!.body).not.toHaveProperty('routeFirst');
		await updateHike('h1', { routeFirst: true });
		await syncNow();
		expect(server.puts.at(-1)!.body).toMatchObject({ routeFirst: true });
		expect(get(hikes).get('h1')).toMatchObject({ routeFirst: true, pending: false });
		await updateHike('h1', { routeFirst: false });
		await syncNow();
		expect(server.puts.at(-1)!.body).toMatchObject({ routeFirst: false });
		server.store('user-a', 'h2', write({ routeFirst: true }));
		await syncNow();
		expect(get(hikes).get('h2')).toMatchObject({ routeFirst: true });
	});

	it('an old copy sent before the pull does not show ends hidden on another phone, and is put right by the answer', async () => {
		await signInAs('a');
		server.store('user-a', 'h1', write({ hideEnds: true, updatedAt: '2026-11-18T11:00:00.000Z' }));
		await replaceAll({ hikes: [local('h1', { hideEnds: false, owner: 'user-a', pending: false })], routeNotes: [] });
		await updateHike('h1', { notes: 'edited here' });
		await syncNow();
		expect(server.puts[0].body).toMatchObject({ notes: 'edited here', hideEnds: false });
		expect(server.puts[0].body.showEndsChosen).toBeUndefined();
		expect(server.rows.get('h1')!.hike).toMatchObject({ notes: 'edited here', hideEnds: true });
		expect(get(hikes).get('h1')).toMatchObject({ notes: 'edited here', hideEnds: true, pending: false });
	});

	describe('ends hidden here with no signal, while another phone changed the hike later', () => {
		const at = (hhmm: string) => `2026-11-18T${hhmm}:00.000Z`;
		beforeEach(async () => {
			await signInAs('a');
			server.store('user-a', 'h1', write({ updatedAt: at('09:00') }));
			await syncNow();
			server.net.down = true;
			setClockForTests(() => at('10:00'));
			await updateHike('h1', { hideEnds: true });
			await syncNow();
			server.store('user-a', 'h1', write({ notes: 'from the other phone', updatedAt: at('10:05') }));
		});
		afterEach(() => setClockForTests(null));
		const settled = () => {
			expect(server.rows.get('h1')!.hike).toMatchObject({ notes: 'from the other phone', hideEnds: true });
			expect(get(hikes).get('h1')).toMatchObject({ notes: 'from the other phone', hideEnds: true, pending: false });
			expect(get(hikes).get('h1')).not.toHaveProperty('hideEndsChosen');
		};

		it('are hidden all the same, on the newer copy, as a new change', async () => {
			expect(serialize({ hikes: [get(hikes).get('h1')!], routeNotes: [] })).not.toContain('hideEndsChosen');
			server.net.down = false;
			setClockForTests(() => at('10:10'));
			await syncNow();
			settled();
			expect(server.puts.map((p) => [p.body.hideEnds, p.body.updatedAt])).toEqual([[true, at('10:00')], [true, at('10:10')]]);
			expect(server.puts[1].body).not.toHaveProperty('hideEndsChosen');
			await syncNow();
			expect(server.puts).toHaveLength(2);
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
			expect(server.rows.get('h1')!.hike.hideEnds).toBe(false);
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
		expect(server.puts.at(-1)!.body).toMatchObject({ hideEnds: false, showEndsChosen: true });
		expect(get(hikes).get('h1')).toMatchObject({ hideEnds: false, pending: false });
		expect(get(hikes).get('h1')).not.toHaveProperty('showEndsChosen');
		await updateHike('h1', { notes: 'later' });
		await syncNow();
		expect(server.puts.at(-1)!.body.showEndsChosen).toBeUndefined();
	});

	it('a server that does not know of the route leading leaves the choice on, and is sent it again when it does', async () => {
		const real = Date.now;
		let ahead = 0;
		vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead);
		try {
			await signInAs('a');
			server.forgets.routeFirst = true;
			await replaceAll({ hikes: [local('h1', { routeFirst: true }), local('h2', { routeFirst: true })], routeNotes: [] });
			await syncNow();
			expect(get(hikes).get('h1')).toMatchObject({ routeFirst: true, pending: false });
			expect(get(syncState)).toMatchObject({ status: 'idle', pendingCount: 0, errorCount: 0 });
			expect(server.puts).toHaveLength(2);
			// Never the phone's own mark.
			expect(server.puts[0].body).toEqual(write({ routeFirst: true }));
			// Not at every sync: nothing says the server has learnt of it.
			await syncNow();
			await syncNow();
			expect(server.puts).toHaveLength(2);
			// An hour on, one hike asks for them all.
			ahead = 61 * 60_000;
			await signInAs('a');
			await syncNow();
			await syncNow();
			expect(server.puts).toHaveLength(3);
			expect(get(hikes).get('h1')).toMatchObject({ routeFirst: true, pending: false });
			server.forgets.routeFirst = false;
			ahead *= 2;
			await signInAs('a');
			await syncNow();
			expect(server.puts).toHaveLength(5);
			for (const id of ['h1', 'h2']) {
				expect(server.rows.get(id)!.hike.routeFirst).toBe(true);
				expect(get(hikes).get(id)).toMatchObject({ routeFirst: true, pending: false });
				expect(get(hikes).get(id)).not.toHaveProperty('routeFirstWaiting');
			}
			await syncNow();
			expect(server.puts).toHaveLength(5);
		} finally {
			vi.mocked(Date.now).mockRestore();
		}
	});

	it('sends the choice again as soon as another hike shows that the server knows of it', async () => {
		await signInAs('a');
		server.forgets.routeFirst = true;
		await replaceAll({ hikes: [local('h1', { routeFirst: true })], routeNotes: [] });
		await syncNow();
		server.forgets.routeFirst = false;
		server.store('user-a', 'h2', write({ routeFirst: false }));
		await syncNow();
		await syncNow();
		expect(server.rows.get('h1')!.hike.routeFirst).toBe(true);
		expect(server.puts).toHaveLength(2);
	});

	it('that the hiker chose who sees a hike logged by hand goes to the account and comes back', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [local('h1', { visibility: 'FRIENDS', shareConfirmed: true })], routeNotes: [] });
		await syncNow();
		expect(server.puts[0].body.shareConfirmed).toBe(true);
		expect(get(hikes).get('h1')).toMatchObject({ visibility: 'FRIENDS', shareConfirmed: true, pending: false });
	});

	it('a server from before that never says so: the hike then reads as its owner\u2019s alone, which there it is', async () => {
		await signInAs('a');
		server.forgets.confirming = true;
		await replaceAll({ hikes: [local('h1', { visibility: 'FRIENDS', shareConfirmed: true })], routeNotes: [] });
		await syncNow();
		expect(visibilityOf(get(hikes).get('h1')!)).toBe('PRIVATE');
		expect(get(hikes).get('h1')).toMatchObject({ visibility: 'FRIENDS', pending: false });
		expect(get(syncState)).toMatchObject({ status: 'idle' });
	});

	it('notesVisibility is always sent as PRIVATE', async () => {
		await signInAs('a');
		// An old export may still carry a shared-notes choice.
		await replaceAll({ hikes: [local('h1', { notesVisibility: 'PUBLIC' })], routeNotes: [] });
		await syncNow();
		expect(server.puts[0].body.notesVisibility).toBe('PRIVATE');
	});

	it('offline: logging a hike keeps it, status offline, uploads on online event', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		const stop = startSync();
		render(HikeLog, { routeId: 'r1' });
		await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'on the ridge' });
		await syncNow();
		expect(server.puts).toHaveLength(0);
		expect(get(syncState)).toMatchObject({ status: 'offline', pendingCount: 1 });
		expect(await screen.findByText('Will send when you have signal')).toBeTruthy();
		expect(get(visibleHikes)[0].notes).toBe('on the ridge');

		online = true;
		server.net.down = false;
		window.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(get(visibleHikes)[0].pending).toBe(false));
		expect(server.puts).toHaveLength(1);
		expect(screen.queryByText('Will send when you have signal')).toBeNull();
		stop();
	});

	it('a review written signed out uploads on sign-in', async () => {
		await replaceAll({ hikes: [local('h1', { date: '2026-07-21' })], routeNotes: [] });
		const stop = startSync();
		await setReview('h1', { enjoyment: 4, water: 'RELIABLE' });
		await signInAs('a');
		await vi.waitFor(() => expect(server.puts).toHaveLength(1), { timeout: 5000 });
		expect(server.puts[0].body.review).toEqual({ enjoyment: 4, water: 'RELIABLE' });
		stop();
	});

	it("a pulled hike's review is stored without null fields", async () => {
		await signInAs('a');
		const row = server.store('user-a', 'p1', write({ updatedAt: '2026-11-18T10:00:00.000Z' }));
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
		expect(server.puts.at(-1)!.body.review).toEqual({ safety: 'MOSTLY' });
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
		server.store('user-a', 'old', write({ notes: 'from phone 2', updatedAt: '2026-11-18T11:00:00.000Z' }));
		server.store('user-a', 'mine', write({ notes: 'server copy', updatedAt: '2026-11-18T11:00:00.000Z' }));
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
		expect(server.rows.get('mine')!.hike.notes).toBe('my edit');
	});

	it('pull compares instants, not strings: a pending local edit 0.5 s newer is kept', async () => {
		await signInAs('a');
		// The server copy is exactly 13:00:05 and arrives as "…:05Z"; as strings it would sort after "…:05.500Z".
		server.store('user-a', 'h1', write({ notes: 'other phone', updatedAt: '2026-11-18T13:00:05.000Z' }));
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
		expect(server.rows.get('h1')!.hike.notes).toBe('my edit');
	});

	it('a pulled hike is stored with canonical instants', async () => {
		await signInAs('a');
		server.store('user-a', 'h1', write({
			updatedAt: '2026-11-18T13:00:05.000Z', startedAt: '2026-11-18T08:00:00.000Z', finishedAt: '2026-11-18T12:00:00.000Z'
		}));
		expect(server.rows.get('h1')!.hike.updatedAt).toBe('2026-11-18T13:00:05Z');
		await syncNow();
		expect(get(hikes).get('h1')).toMatchObject({
			updatedAt: '2026-11-18T13:00:05.000Z', startedAt: '2026-11-18T08:00:00.000Z', finishedAt: '2026-11-18T12:00:00.000Z'
		});
	});

	it('pull pages with hasMore and stores the cursor per user', async () => {
		server.setPageSize(2);
		for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) server.store('user-a', id, write({ notes: id }));
		server.store('user-b', 'q1', write({ notes: 'q1' }));
		await signInAs('a');
		await syncNow();
		expect(server.gets.map((g) => g.since)).toEqual([0, 2, 4]);
		expect(await getMeta('syncCursor:user-a')).toBe(5);
		expect([...get(hikes).keys()].sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);

		await syncNow();
		expect(server.gets.at(-1)).toEqual({ user: 'user-a', since: 5 });

		await signOut();
		await signInAs('b');
		await syncNow();
		expect(server.gets.at(-1)).toEqual({ user: 'user-b', since: 0 });
		expect(await getMeta('syncCursor:user-b')).toBe(6);
		expect(await getMeta('syncCursor:user-a')).toBe(5);
	});

	it('tombstone from server hides the hike locally', async () => {
		await signInAs('a');
		server.store('user-a', 'gone', write({ deleted: true, notes: '', updatedAt: '2026-11-18T09:00:00.000Z' }));
		server.store('user-a', 'gone2', write({ deleted: true, notes: '', updatedAt: '2026-11-18T09:00:00.000Z' }));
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
		expect(server.puts).toHaveLength(1);
		await updateHike('h1', { notes: 'edited' });
		expect(get(hikes).get('h1')!.syncError).toBeUndefined();
		await syncNow();
		expect(server.puts).toHaveLength(2);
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
		expect(server.puts.map((p) => p.body.notes)).toEqual(['first', 'second']);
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
		expect(server.puts.filter((p) => p.user === 'user-b').map((p) => p.id)).toEqual([h2.id]);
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
		expect(server.rows.get(h.id)!.owner).toBe('user-a');
		expect(get(hikes).get(h.id)).toMatchObject({ owner: 'user-a', pending: false });
		await signInAs('b');
		await syncNow();
		expect(get(visibleHikes).map((x) => x.id)).not.toContain(h.id);
		expect(server.puts.filter((p) => p.user === 'user-b')).toHaveLength(0);
	});

	it('a hike logged signed in but not yet sent stays with that account, never the next', async () => {
		await signInAs('a');
		online = false;
		server.net.down = true;
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'offline by A' });
		await syncNow();
		expect(server.puts).toHaveLength(0);
		online = true;
		server.net.down = false;
		await signOut();
		await signInAs('b');
		await syncNow();
		expect(get(visibleHikes).map((x) => x.id)).not.toContain(h.id);
		expect(server.puts.filter((p) => p.user === 'user-b')).toHaveLength(0);
		expect(get(hikes).get(h.id)).toMatchObject({ owner: 'user-a', pending: true });
	});

	it('a pulled plan with null legs is stored without them and survives export then import', async () => {
		await signInAs('a');
		server.store('user-a', 'p1', write({ plan: { main: 'r1/main/main', reversed: true } }));
		expect(server.rows.get('p1')!.hike.plan).toEqual({ approach: null, main: 'r1/main/main', exit: null, reversed: true });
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
		expect(server.puts.map((p) => p.id)).toEqual(['h1']);
		expect(get(hikes).get('h1')).not.toHaveProperty('syncError');
		expect(get(syncState)).toMatchObject({ pendingCount: 0, errorCount: 0 });
		await syncNow();
		expect(server.puts).toHaveLength(1);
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
		expect(server.puts).toHaveLength(1);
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
		expect(server.puts).toHaveLength(0);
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
		expect(server.puts).toHaveLength(0);
		expect(server.gets).toHaveLength(0);
		expect(get(syncState).status).toBe('off');
		stop();
	});

	it('signing in starts a sync', async () => {
		await replaceAll({ hikes: [local('h1')], routeNotes: [] });
		const stop = startSync();
		await signInAs('a');
		await vi.waitFor(() => expect(server.puts).toHaveLength(1));
		await syncNow();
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
		expect(server.puts).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1);
		await vi.waitFor(() => expect(server.puts).toHaveLength(2));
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
		await vi.waitFor(() => expect(server.puts.map((p) => p.id)).toEqual(['imported']));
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

	it('runOnce order puts photos after hikes', async () => {
		await signInAs('a');
		await syncNow();
		const h = await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
		const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
		const p = await photos.addPhoto(h.id, { full: jpeg, thumb: jpeg, width: 1, height: 1, takenAt: null, place: null }, null);
		server.log.length = 0;
		server.net.logPhotoPulls = true;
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
		server.net.logPhotoPulls = true;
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
		server.net.logPhotoPulls = true;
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

describe('recordings without a hike in a run', () => {
	const wipeTracks = async () => {
		await tracks.resetTracksForTests();
		await new Promise<void>((resolve, reject) => {
			const req = indexedDB.deleteDatabase('spoorsny-tracks');
			req.onsuccess = () => resolve();
			req.onerror = () => reject(req.error);
		});
	};
	beforeEach(async () => {
		await hydrate();
		await wipeTracks();
		await signInAs('a');
		await tracks.applyServerTrack('t1', () => trackOf({ id: 't1', name: 'Morning', owner: 'user-a', uploaded: true }));
		// Seen here without a hike long enough ago.
		await setMeta('unownedSince', { t1: 0 });
	});
	afterEach(wipeTracks);

	it('leaves one seen for the first time: its hike may still be on the way', async () => {
		await setMeta('unownedSince', {});
		await syncNow();
		expect(get(hikes).has('t1')).toBe(false);
		// The phone that saved it sends the hike after the track.
		server.store('user-a', 'h1', write({ trackId: 't1' }));
		await syncNow();
		expect([...get(hikes).keys()]).toEqual(['h1']);
		expect(await getMeta('unownedSince')).toEqual({});
	});

	it('a hike that cannot be written holds back nothing else, and shows as an error', async () => {
		const full = vi.spyOn(journalDb, 'putHike').mockRejectedValue(new Error('disk full'));
		const notes = vi.spyOn(journalDb, 'getMeta');
		const repair = vi.spyOn(figures, 'repairFigures');
		try {
			server.net.logPhotoPulls = true;
			await syncNow();
			expect(full).toHaveBeenCalled();
			expect(get(hikes).has('t1')).toBe(false);
			expect(server.log).toEqual(expect.arrayContaining(['visits:get', 'photos:get']));
			expect(notes.mock.calls.map(([key]) => key)).toContain('noteCursor:user-a');
			expect(repair).toHaveBeenCalled();
			expect(get(syncState).status).toBe('error');
		} finally {
			for (const spy of [full, notes, repair]) spy.mockRestore();
		}
		await syncNow();
		expect(get(hikes).has('t1')).toBe(true);
		expect(get(syncState).status).toBe('idle');
	});

	it('adopts one once the hikes and the tracks have been pulled, and the next run sends it', async () => {
		await syncNow();
		expect(get(hikes).get('t1')).toMatchObject({ trackId: 't1', title: 'Morning', visibility: 'PRIVATE', owner: 'user-a', pending: true });
		await syncNow();
		expect(server.puts.map((p) => p.id)).toEqual(['t1']);
		expect(server.puts[0].body).toMatchObject({ trackId: 't1', visibility: 'PRIVATE', shareConfirmed: true });
		expect(get(hikes).get('t1')).toMatchObject({ pending: false });
	});

	it('starts the run that sends it', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		startSync();
		await syncNow();
		await vi.advanceTimersByTimeAsync(2000);
		await vi.waitFor(() => expect(server.puts.map((p) => p.id)).toEqual(['t1']));
	});

	describe('one that has to wait', () => {
		const GRACE = 10 * 60_000;
		const runs = () => server.gets.length;
		beforeEach(async () => {
			await setMeta('unownedSince', {});
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
			startSync();
			await syncNow();
			await vi.advanceTimersByTimeAsync(5000);
			await syncNow();
			expect(get(hikes).has('t1')).toBe(false);
		});

		it('starts the run that adopts it, once its wait is over, and no other', async () => {
			const before = runs();
			await vi.advanceTimersByTimeAsync(GRACE - 10_000);
			expect(runs()).toBe(before);
			await vi.advanceTimersByTimeAsync(10_000);
			await vi.waitFor(() => expect(get(hikes).has('t1')).toBe(true));
			// The one that sends it, and then no more.
			await vi.advanceTimersByTimeAsync(5000);
			await vi.waitFor(() => expect(server.puts.map((p) => p.id)).toEqual(['t1']));
			const after = runs();
			await vi.advanceTimersByTimeAsync(3 * GRACE);
			expect(runs()).toBe(after);
		});

		it('starts one for the earliest, then for the next', async () => {
			await vi.advanceTimersByTimeAsync(4 * 60_000);
			await tracks.applyServerTrack('t2', () => trackOf({ id: 't2', owner: 'user-a', uploaded: true }));
			await syncNow();
			await vi.advanceTimersByTimeAsync(6 * 60_000);
			await vi.waitFor(() => expect([...get(hikes).keys()]).toEqual(['t1']));
			await vi.advanceTimersByTimeAsync(4 * 60_000 + 5000);
			await vi.waitFor(() => expect([...get(hikes).keys()].sort()).toEqual(['t1', 't2']));
		});

		it('starts none once its hike has come, nor when signed out', async () => {
			server.store('user-a', 'h1', write({ trackId: 't1' }));
			await syncNow();
			const before = runs();
			await vi.advanceTimersByTimeAsync(2 * GRACE);
			expect(runs()).toBe(before);

			await tracks.applyServerTrack('t2', () => trackOf({ id: 't2', owner: 'user-a', uploaded: true }));
			await syncNow();
			expect(vi.getTimerCount()).toBe(1);
			await signOut();
			expect(vi.getTimerCount()).toBe(0);
		});
	});

	it('adopts none that a hike pulled in the same run has as its line', async () => {
		server.store('user-a', 'h1', write({ trackId: 't1' }));
		await syncNow();
		expect([...get(hikes).keys()]).toEqual(['h1']);
	});

	it('adopts nothing when the pull of hikes or of tracks failed', async () => {
		server.net.hikePullBroken = true;
		await syncNow();
		expect(get(syncState).status).toBe('error');
		expect(get(hikes).has('t1')).toBe(false);

		server.net.hikePullBroken = false;
		server.net.trackPullDown = true;
		await syncNow();
		expect(get(syncState).status).toBe('offline');
		expect(get(hikes).has('t1')).toBe(false);

		server.net.trackPullDown = false;
		await syncNow();
		expect(get(hikes).has('t1')).toBe(true);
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
		expect(server.log).toEqual([]);
		expect(get(pendingOutbox)).toHaveLength(3);
		online = true;
		server.net.down = false;
		await syncNow();
		expect(server.log).toEqual([`hike:${hike.id}`, `report:${first}`, 'confirm:rep-9', `report:${second}`]);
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
		expect(server.log.slice(-2)).toEqual([`hike:${hike.id}`, `report:${id}`]);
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
	const summary: HikeSummary = {
		version: 1, planned: null, pace: null, passed: [], shape: [], routeLine: null, profile: null,
		actual: { distanceM: 5120, ascentM: 310, elapsedS: 7200, movingS: 6100, stoppedS: 1100 }
	};
	const mine = () => local('h1', { owner: 'user-a', pending: false });

	it('is pushed, and pulled onto a phone that never had it', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [mine()], routeNotes: [] });
		await setSummary('h1', summary);
		await syncNow();
		expect(server.puts[0].body.summary).toEqual(summary);
		expect(get(hikes).get('h1')).toMatchObject({ summary, pending: false });

		await replaceAll({ hikes: [], routeNotes: [] });
		await setMeta('syncCursor:user-a', 0);
		await syncNow();
		expect(get(hikes).get('h1')!.summary).toEqual(summary);
	});

	it('signed out, nothing is sent', async () => {
		await replaceAll({ hikes: [local('h1')], routeNotes: [] });
		const fetched = vi.spyOn(server, 'f');
		await setSummary('h1', summary);
		await syncNow();
		expect(server.puts).toHaveLength(0);
		expect(server.gets).toHaveLength(0);
		expect(get(hikes).get('h1')).toMatchObject({ summary, pending: true });
		fetched.mockRestore();
	});

	it('is kept when the server answers a push without one, and is not sent again', async () => {
		server.forgets.summaries = true;
		await signInAs('a');
		await replaceAll({ hikes: [mine()], routeNotes: [] });
		await setSummary('h1', summary);
		await syncNow();
		expect(get(hikes).get('h1')).toMatchObject({ summary, pending: false });
		await syncNow();
		expect(server.puts).toHaveLength(1);
	});

	it('is kept when a pulled hike has none', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [{ ...mine(), summary }], routeNotes: [] });
		server.store('user-a', 'h1', write({ notes: 'other phone', updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(get(hikes).get('h1')).toMatchObject({ notes: 'other phone', summary, pending: false });
	});

	it('loses its ends when a pulled hike has them hidden and no summary', async () => {
		await signInAs('a');
		const shown: HikeSummary = {
			...summary, shape: [[[18.4, -33.9], [18.41, -33.91]]], routeLine: [[18.4, -33.9], [18.42, -33.92]],
			profile: [{ distanceM: 0, elevationM: 100 }], passed: [{ name: 'Gate', kind: 'gate', at: 1 }]
		};
		await replaceAll({ hikes: [{ ...mine(), routeId: null, title: 'Walk', summary: shown }], routeNotes: [] });
		server.store('user-a', 'h1', write({ routeId: null, title: 'Walk', hideEnds: true, updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(get(hikes).get('h1')).toMatchObject({
			hideEnds: true, pending: false,
			summary: { shape: [], profile: null, routeLine: null, passed: [{ name: 'Gate', kind: 'gate', at: null }] }
		});
	});

	it('goes when the pulled hike is deleted', async () => {
		await signInAs('a');
		await replaceAll({ hikes: [{ ...mine(), summary }], routeNotes: [] });
		server.store('user-a', 'h1', write({ deleted: true, updatedAt: '2026-11-18T11:00:00.000Z' }));
		await syncNow();
		expect(get(hikes).get('h1')!.deleted).toBe(true);
		expect(get(hikes).get('h1')).not.toHaveProperty('summary');
	});
});
