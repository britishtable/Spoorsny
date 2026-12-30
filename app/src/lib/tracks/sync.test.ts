import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import { api, configureSession, signIn, signOut, type StoredSession, type TokenStorage } from '$lib/account/session';
import { hikes, journalLoaded, logHike, replaceAll, setClockForTests } from '$lib/journal/store';
import { adoptRecordings } from '$lib/library/adopt';
import { deleteHikeAndLine } from '$lib/library/remove';
import { ownRoutes } from '$lib/library/store';
import { resetDbForTests, setMeta } from '$lib/journal/db';
import { hydrateOutbox } from '$lib/reports/outbox';
import { requeueRefused, syncNow, syncState } from '$lib/sync/sync';
import * as tracks from './store';
import { pullTracks } from './sync';
import { decodeTrackFile, encodeTrackFile } from './file';
import type { ParsedTrack } from './gpx';
import { syntheticWalk } from '../hike/fixtures/synthetic-walk';
import { makeSummary } from '../hike/summary-view';
import { getMeta } from '$lib/journal/db';
import type { DemTile } from './heights';

const map = vi.hoisted(() => ({ edition: 1 as number | undefined, published: true, read: async (): Promise<DemTile | null> => null }));
vi.mock('./terrain-reader', () => ({ terrainReader: () => Object.assign(() => map.read(), { edition: map.edition, published: map.published }) }));

type ServerTrack = components['schemas']['Track'];
type TrackWrite = components['schemas']['TrackWrite'];
type HikeWrite = components['schemas']['HikeWrite'];

const BASE = 'http://srv';
const R2 = 'http://r2';
const USERS: Record<string, { id: string; displayName: string; initials: string }> = {
	a: { id: 'user-a', displayName: 'Anele', initials: 'A' },
	b: { id: 'user-b', displayName: 'Bongi', initials: 'B' }
};
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status: number, detail: string) => json({ status, detail }, status);

/** The server of Task 5 (tracks) and Task 3 (hikes), and the bucket beside it. */
function fakeServer() {
	const rows = new Map<string, { owner: string; track: ServerTrack }>();
	const objects = new Map<string, Blob>();
	const hikeRows = new Map<string, { owner: string; body: HikeWrite; revision: number }>();
	let revision = 0;
	/** Every call that matters, in order: "upload:<id>", "r2put:<id>", "track:<id>", "file:<id>", "r2get:<id>", "hike:<id>". */
	const log: string[] = [];
	const net = { down: false, r2Down: false, r2Put: 200, r2Get: 200, failTrackPut: new Set<string>(), garbleTrackPut: new Set<string>(),
		/** The server's own time, with microseconds: nothing is kept as later. Null: whatever is sent. */
		clock: null as string | null,
		/** A server from before times were compared to the millisecond. */
		micros: false };
	/** When a write counts as made, and whether the copy kept is later than that. */
	const madeAt = (at: string) => (net.clock !== null && Date.parse(at) > Date.parse(net.clock) ? net.clock : at);
	const later = (kept: string, at: string) => {
		const by = Date.parse(kept) - Date.parse(at);
		return by > 0 || (net.micros && by === 0 && /\.\d{4,}Z$/.test(kept) && kept !== at);
	};
	const trackPuts: TrackWrite[] = [];
	const hikePuts: HikeWrite[] = [];
	/** The size each upload URL was signed for: storage refuses a body of any other length, as R2 does. */
	const signed = new Map<string, number>();
	const key = (owner: string, id: string) => `tracks/${owner}/${id}.json.gz`;

	function store(owner: string, id: string, w: TrackWrite, fileBytes: number): ServerTrack {
		const track: ServerTrack = {
			id, name: w.name, source: w.source, addedAt: w.addedAt, startedAt: w.startedAt ?? null, endedAt: w.endedAt ?? null,
			distanceM: w.distanceM, ascentM: w.ascentM ?? null, movingS: w.movingS ?? null, bbox: w.bbox ?? null,
			line: w.deleted ? null : (w.line ?? null), updatedAt: w.updatedAt, deleted: w.deleted, fileBytes, revision: ++revision,
			terrain: w.deleted ? null : (w.terrain ?? null)
		};
		rows.set(id, { owner, track });
		return track;
	}

	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		if (net.down) throw new TypeError('Failed to fetch');
		const url = new URL(req.url);
		const p = url.pathname;
		if (url.origin === R2) {
			if (net.r2Down) throw new TypeError('Failed to fetch');
			const k = decodeURIComponent(p.slice(1));
			const id = k.split('/')[2].replace('.json.gz', '');
			if (req.method === 'PUT') {
				log.push(`r2put:${id}`);
				if (net.r2Put !== 200) return new Response('no', { status: net.r2Put });
				expect(req.headers.get('content-type')).toBe('application/gzip');
				const blob = await req.blob();
				if (blob.size !== signed.get(k)) return new Response('SignatureDoesNotMatch', { status: 403 });
				objects.set(k, blob);
				return new Response(null, { status: 200 });
			}
			log.push(`r2get:${id}`);
			if (net.r2Get !== 200 || !objects.has(k)) return new Response('no', { status: net.r2Get === 200 ? 404 : net.r2Get });
			return new Response(objects.get(k));
		}
		if (p === '/api/v1/auth/login') {
			const { email } = await req.json();
			const k = String(email)[0];
			return json({ accessToken: `tok-${k}`, accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: `r-${k}` });
		}
		if (p === '/api/v1/auth/logout') return new Response(null, { status: 204 });
		const user = USERS[(req.headers.get('Authorization') ?? '').replace('Bearer tok-', '')];
		if (!user) return json({ detail: 'Sign in again.' }, 401);
		if (p === '/api/v1/me') return json({ ...user, role: 'USER' });

		let m = p.match(/^\/api\/v1\/tracks\/([^/]+)\/upload$/);
		if (m && req.method === 'POST') {
			log.push(`upload:${m[1]}`);
			const row = rows.get(m[1]);
			if (row && (row.owner !== user.id || row.track.deleted)) return problem(409, 'This track id is already in use.');
			const bytes = (await req.json().catch(() => null))?.bytes;
			if (typeof bytes !== 'number' || bytes < 1) return problem(400, 'Say how big the track file is: at most 5 MB.');
			signed.set(key(user.id, m[1]), bytes);
			return json({ url: `${R2}/${encodeURIComponent(key(user.id, m[1]))}`, headers: { 'Content-Type': 'application/gzip' }, expiresAt: new Date().toISOString() });
		}
		m = p.match(/^\/api\/v1\/tracks\/([^/]+)\/file$/);
		if (m && req.method === 'GET') {
			log.push(`file:${m[1]}`);
			const row = rows.get(m[1]);
			if (!row || row.owner !== user.id || row.track.deleted) return problem(404, 'Not found');
			return json({ url: `${R2}/${encodeURIComponent(key(user.id, m[1]))}`, headers: {}, expiresAt: new Date().toISOString() });
		}
		m = p.match(/^\/api\/v1\/tracks\/([^/]+)$/);
		if (m && req.method === 'PUT') {
			const id = m[1];
			const w = (await req.json()) as TrackWrite;
			log.push(`track:${id}`);
			trackPuts.push(w);
			if (net.failTrackPut.has(id)) return problem(500, 'Internal Server Error');
			// A 200 the phone can't read: a failure nobody planned for.
			if (net.garbleTrackPut.has(id)) return json({});
			if (w.name.length > 120) return problem(400, 'A track name can be at most 120 characters.');
			if ((w.line ?? []).reduce((n, s) => n + s.length, 0) > 2000) return problem(400, 'A line can have at most 2000 points.');
			const row = rows.get(id);
			if (row && row.owner !== user.id) return problem(409, 'This track id is already in use.');
			if (row && (row.track.deleted || (!w.deleted && later(row.track.updatedAt, madeAt(w.updatedAt))))) {
				return json(row.track);
			}
			const k = key(user.id, id);
			if (!w.deleted && !objects.has(k)) return problem(409, 'Upload the track file first.');
			const bytes = objects.get(k)?.size ?? 0;
			if (w.deleted) objects.delete(k);
			return json(store(user.id, id, { ...w, updatedAt: madeAt(w.updatedAt) }, bytes));
		}
		if (p === '/api/v1/tracks' && req.method === 'GET') {
			const since = Number(url.searchParams.get('since') ?? 0);
			const mine = [...rows.values()]
				.filter((r) => r.owner === user.id && r.track.revision > since)
				.map((r) => r.track)
				.sort((x, y) => x.revision - y.revision);
			return json({ tracks: mine, next: mine.length ? mine[mine.length - 1].revision : since, hasMore: false });
		}
		m = p.match(/^\/api\/v1\/hikes\/(.+)$/);
		if (m && req.method === 'PUT') {
			// Task 3: a hike may name a track the server does not hold yet.
			const sent = (await req.json()) as HikeWrite;
			const body = { ...sent, updatedAt: madeAt(sent.updatedAt) };
			log.push(`hike:${m[1]}`);
			const old = hikeRows.get(m[1]);
			// Last write wins, a write as old as the stored one too.
			const r = old && later(old.body.updatedAt, body.updatedAt) ? old : { owner: user.id, body, revision: ++revision };
			hikeRows.set(m[1], r);
			hikePuts.push(body);
			return json({ id: m[1], ...r.body, plan: null, review: null, revision: r.revision });
		}
		if (p === '/api/v1/hikes' && req.method === 'GET') {
			const since = Number(url.searchParams.get('since') ?? 0);
			const mine = [...hikeRows].filter(([, r]) => r.owner === user.id && r.revision > since).sort((x, y) => x[1].revision - y[1].revision);
			return json({
				hikes: mine.map(([id, r]) => ({ id, ...r.body, plan: null, review: null, revision: r.revision })),
				next: mine.at(-1)?.[1].revision ?? since, hasMore: false
			});
		}
		if (p === '/api/v1/visits' && req.method === 'GET') {
			return json({ visits: [], next: Number(url.searchParams.get('since') ?? 0), hasMore: false });
		}
		if (p === '/api/v1/photos' && req.method === 'GET') {
			return json({ photos: [], next: Number(url.searchParams.get('since') ?? 0), hasMore: false });
		}
		return json({ detail: 'Not found' }, 404);
	}) as typeof fetch;

	return { f, rows, objects, hikeRows, log, net, store, key, trackPuts, hikePuts };
}

function memoryStorage(): TokenStorage {
	let v: StoredSession | null = null;
	return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
}

// 0.001 deg of latitude is 111.2 m.
const climb: ParsedTrack = {
	name: 'Climb',
	segments: [
		[[19.3, -33.4, 100, 1_000], [19.3, -33.401, 150, 61_000], [19.3, -33.402, 140, 121_000]],
		[[19.31, -33.41, 140, 200_000], [19.31, -33.411, 200, 260_000]]
	],
	marks: [{ lon: 19.3, lat: -33.4005, name: 'Spring' }]
};

let server: ReturnType<typeof fakeServer>;
let tick = 0;
let offset = 0;
const realNow = Date.now.bind(Date);

const signInAs = (k: 'a' | 'b') => signIn(`${k}@example.com`, 'a-long-password');
const wipe = (name: string) => new Promise<void>((resolve, reject) => {
	const req = indexedDB.deleteDatabase(name);
	req.onsuccess = () => resolve();
	req.onerror = () => reject(req.error);
});
const record = (id: string) => get(tracks.trackRecords).find((t) => t.id === id);
const trackLog = () => server.log.filter((l) => !l.startsWith('hike:'));

beforeEach(async () => {
	tick = 0;
	offset = 0;
	// Time stands still unless a test moves it.
	const base = realNow();
	vi.spyOn(Date, 'now').mockImplementation(() => base + offset);
	setClockForTests(() => new Date(Date.parse('2026-12-21T12:00:00.000Z') + 1000 * tick++).toISOString());
	await resetDbForTests();
	await wipe('kaapspoor');
	await tracks.resetTracksForTests();
	await wipe('spoorsny-tracks');
	await hydrateOutbox();
	await replaceAll({ hikes: [], routeNotes: [] });
	await setMeta('syncCursor:user-a', 0);
	await setMeta('syncCursor:user-b', 0);
	server = fakeServer();
	vi.stubGlobal('fetch', server.f);
	configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
});

afterEach(async () => {
	await syncNow();
	await signOut();
	setClockForTests(null);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('tracks sync', () => {
	it('push uploads the file before the record, then marks it synced', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		expect(trackLog()).toEqual([`upload:${t.id}`, `r2put:${t.id}`, `track:${t.id}`]);
		expect(record(t.id)).toMatchObject({ pending: false, uploaded: true, owner: 'user-a', segments: climb.segments });
		expect(record(t.id)).not.toHaveProperty('syncError');
		const row = server.rows.get(t.id)!;
		expect(row).toMatchObject({ owner: 'user-a', track: { name: 'Climb', source: 'RECORDED', movingS: 180, ascentM: 110 } });
		expect(row.track.line).toEqual([[[19.3, -33.4], [19.3, -33.402]], [[19.31, -33.41], [19.31, -33.411]]]);
		expect(await decodeTrackFile(server.objects.get(server.key('user-a', t.id))!))
			.toEqual({ segments: climb.segments, marks: climb.marks });
		// Nothing left to send.
		await syncNow();
		expect(trackLog().filter((l) => !l.startsWith('file:'))).toHaveLength(3);
	});

	it('a track whose upload failed retries after its backoff, not before', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		server.net.r2Put = 503;
		await syncNow();
		expect(record(t.id)).toMatchObject({ pending: true, uploaded: false, attempts: 1 });
		expect(record(t.id)!.nextTryAt).toBe(Date.now() + 30_000);
		expect(server.rows.has(t.id)).toBe(false);

		server.net.r2Put = 200;
		offset += 20_000;
		await syncNow();
		expect(trackLog().filter((l) => l.startsWith('r2put'))).toHaveLength(1);

		// A second failure waits twice as long.
		server.net.r2Put = 503;
		offset += 11_000;
		await syncNow();
		expect(record(t.id)).toMatchObject({ attempts: 2 });
		expect(record(t.id)!.nextTryAt).toBe(Date.now() + 60_000);

		server.net.r2Put = 200;
		offset += 61_000;
		await syncNow();
		expect(record(t.id)).toMatchObject({ pending: false, uploaded: true });
		expect(record(t.id)!.attempts ?? 0).toBe(0);
		expect(record(t.id)!.nextTryAt).toBeUndefined();
	});

	it('the backoff survives a restart', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		server.net.r2Put = 503;
		await syncNow();
		server.net.r2Put = 200;
		await tracks.resetTracksForTests();
		await syncNow();
		expect(trackLog().filter((l) => l.startsWith('r2put'))).toHaveLength(1);
		expect(record(t.id)).toMatchObject({ pending: true, attempts: 1 });
	});

	it('409 file-missing sets uploaded false and the next run uploads again', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		// The bucket lost the file; the phone thinks it is there and renames the track.
		server.objects.clear();
		await tracks.renameTrack(t.id, 'Day one');
		server.log.length = 0;
		await syncNow();
		expect(trackLog()).toEqual([`track:${t.id}`]);
		expect(record(t.id)).toMatchObject({ pending: true, uploaded: false, name: 'Day one', segments: climb.segments });
		expect(record(t.id)).not.toHaveProperty('syncError');

		await syncNow();
		expect(trackLog()).toEqual([`track:${t.id}`, `upload:${t.id}`, `r2put:${t.id}`, `track:${t.id}`]);
		expect(record(t.id)).toMatchObject({ pending: false, uploaded: true });
		expect(server.rows.get(t.id)!.track.name).toBe('Day one');
	});

	it('first sign-in uploads tracks from before the update once; a second sign-in sends nothing', async () => {
		// A phone with a track saved before accounts: database version 1.
		await tracks.resetTracksForTests();
		const old = { ...climb, id: crypto.randomUUID(), source: 'recorded', addedAt: Date.parse('2026-12-01T08:00:00Z'),
			distanceM: 333.6, ascentM: 110, startedAt: 1_000, endedAt: 260_000, bbox: [19.3, -33.411, 19.31, -33.4], visible: true };
		await new Promise<void>((resolve, reject) => {
			const req = indexedDB.open('spoorsny-tracks', 1);
			req.onupgradeneeded = () => req.result.createObjectStore('tracks', { keyPath: 'id' });
			req.onsuccess = () => {
				const tx = req.result.transaction('tracks', 'readwrite');
				tx.objectStore('tracks').put(old);
				tx.oncomplete = () => { req.result.close(); resolve(); };
				tx.onerror = () => reject(tx.error);
			};
			req.onerror = () => reject(req.error);
		});
		await signInAs('a');
		await syncNow();
		expect(trackLog()).toEqual([`upload:${old.id}`, `r2put:${old.id}`, `track:${old.id}`]);
		expect(server.rows.get(old.id)!.track).toMatchObject({ addedAt: '2026-12-01T08:00:00.000Z', name: 'Climb' });
		expect(record(old.id)).toMatchObject({ owner: 'user-a', pending: false });

		await signOut();
		await signInAs('a');
		server.log.length = 0;
		await syncNow();
		expect(trackLog().filter((l) => !l.startsWith('file:') && !l.startsWith('r2get:'))).toEqual([]);
	});

	it("another account's tracks are hidden and not pushed while I'm signed in", async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		// Renamed with no signal: waiting to sync, for Anele.
		server.net.down = true;
		await tracks.renameTrack(t.id, 'Mine');
		await syncNow();
		server.net.down = false;
		await signOut();

		await signInAs('b');
		expect(get(tracks.savedTracks)).toEqual([]);
		server.log.length = 0;
		await syncNow();
		expect(trackLog()).toEqual([]);
		expect(record(t.id)).toMatchObject({ owner: 'user-a', pending: true, name: 'Mine', segments: climb.segments });
		// Back as Anele, it shows again.
		await signOut();
		await signInAs('a');
		expect(get(tracks.savedTracks).map((x) => x.id)).toEqual([t.id]);
	});

	it('pull on a new phone stores the record, then downloads the file', async () => {
		// Saved from another phone.
		const id = crypto.randomUUID();
		const other = { ...climb, id, source: 'recorded', addedAt: 0, distanceM: 333.6, ascentM: 110, startedAt: 1_000,
			endedAt: 260_000, bbox: [19.3, -33.411, 19.31, -33.4], visible: true, movingS: 180, updatedAt: '', deleted: false,
			owner: 'user-a', pending: false, uploaded: true } as tracks.SavedTrack;
		server.objects.set(server.key('user-a', id), await encodeTrackFile(other));
		server.store('user-a', id, {
			name: 'Climb', source: 'RECORDED', addedAt: '2026-12-01T08:00:00Z', startedAt: '1970-01-01T00:00:01Z',
			endedAt: '1970-01-01T00:04:20Z', distanceM: 333.6, ascentM: 110, movingS: 180, bbox: [19.3, -33.411, 19.31, -33.4],
			line: [[[19.3, -33.4], [19.3, -33.402]]], updatedAt: '2026-12-01T09:00:00Z', deleted: false
		}, 100);

		// The first try at the file fails: the record waits for it.
		server.net.r2Get = 500;
		await signInAs('a');
		await syncNow();
		expect(record(id)).toMatchObject({
			name: 'Climb', source: 'recorded', owner: 'user-a', pending: false, uploaded: true, needsFile: true, segments: [],
			addedAt: Date.parse('2026-12-01T08:00:00Z'), startedAt: 1_000, endedAt: 260_000, movingS: 180, visible: true,
			updatedAt: '2026-12-01T09:00:00.000Z'
		});

		server.net.r2Get = 200;
		await syncNow();
		expect(record(id)).toMatchObject({ needsFile: false, segments: climb.segments, marks: climb.marks, pending: false });
		// It came from the account: nothing goes back up.
		expect(trackLog().filter((l) => l.startsWith('upload') || l.startsWith('track'))).toEqual([]);
	});

	it('pull keeps the points the phone has and a newer local edit', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		// Renamed on another phone.
		const row = server.rows.get(t.id)!.track;
		server.store('user-a', t.id, { ...row, name: 'From the other phone', updatedAt: '2026-12-21T13:00:00.000Z' } as TrackWrite, row.fileBytes);
		await syncNow();
		expect(record(t.id)).toMatchObject({ name: 'From the other phone', segments: climb.segments, marks: climb.marks, needsFile: false });

		// Renamed here later, with no signal; the other phone's older rename does not win.
		server.net.down = true;
		setClockForTests(() => '2026-12-21T15:00:00.000Z');
		await tracks.renameTrack(t.id, 'Mine');
		server.net.down = false;
		server.store('user-a', t.id, { ...row, name: 'Older', updatedAt: '2026-12-21T14:00:00.000Z' } as TrackWrite, row.fileBytes);
		await syncNow();
		expect(record(t.id)).toMatchObject({ name: 'Mine', pending: false });
		expect(server.rows.get(t.id)!.track.name).toBe('Mine');
	});

	it('a pull does not undo a change to the points still waiting to go up', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		// Heights changed here (the file must go up again), and the upload fails.
		const changed = climb.segments.map((s) => s.map(([lon, lat, , at]) => [lon, lat, 500, at] as [number, number, number, number | null]));
		await tracks.applyServerTrack(t.id, (c) => c && { ...c, segments: changed, ascentM: 999, pending: true, uploaded: false });
		server.net.r2Put = 503;
		// Meanwhile another phone renamed it.
		const row = server.rows.get(t.id)!.track;
		server.store('user-a', t.id, { ...row, name: 'Renamed elsewhere', updatedAt: '2026-12-21T13:00:00.000Z' } as TrackWrite, row.fileBytes);
		await syncNow();
		expect(record(t.id)).toMatchObject({
			name: 'Renamed elsewhere', segments: changed, ascentM: 999, pending: true, uploaded: false, updatedAt: '2026-12-21T13:00:00.000Z'
		});

		server.net.r2Put = 200;
		offset += 31_000;
		await syncNow();
		expect(record(t.id)).toMatchObject({ pending: false, uploaded: true, ascentM: 999, segments: changed, name: 'Renamed elsewhere' });
		expect(server.rows.get(t.id)!.track).toMatchObject({ ascentM: 999, name: 'Renamed elsewhere' });
		expect((await decodeTrackFile(server.objects.get(server.key('user-a', t.id))!)).segments).toEqual(changed);
	});

	it('a file download with no signal ends the run offline', async () => {
		const id = crypto.randomUUID();
		server.store('user-a', id, { name: 'Climb', source: 'RECORDED', addedAt: '2026-12-01T08:00:00Z', distanceM: 1,
			updatedAt: '2026-12-01T09:00:00Z', deleted: false }, 100);
		server.net.r2Down = true;
		await signInAs('a');
		await syncNow();
		expect(get(syncState).status).toBe('offline');
		expect(record(id)).toMatchObject({ needsFile: true });
		server.net.r2Down = false;
	});

	it('a pulled tombstone removes the local track', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		const row = server.rows.get(t.id)!.track;
		server.store('user-a', t.id, { ...row, deleted: true, updatedAt: '2026-12-21T13:00:00.000Z' } as TrackWrite, 0);
		await syncNow();
		expect(record(t.id)).toBeUndefined();
	});

	it('a pulled tombstone removes a track changed here since, that waits to go up', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		const row = server.rows.get(t.id)!.track;
		server.store('user-a', t.id, { ...row, deleted: true, updatedAt: '2026-12-21T12:30:00.000Z' } as TrackWrite, 0);
		setClockForTests(() => '2026-12-21T15:00:00.000Z');
		await tracks.renameTrack(t.id, 'Mine');
		expect(record(t.id)).toMatchObject({ pending: true, updatedAt: '2026-12-21T15:00:00.000Z' });
		await pullTracks(api()!, 'user-a');
		expect(record(t.id)).toBeUndefined();
	});

	it('a pulled live track does not replace a deletion waiting to go up, though it is the later', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		await tracks.deleteTrack(t.id);
		const row = server.rows.get(t.id)!.track;
		server.store('user-a', t.id, { ...row, name: 'Renamed elsewhere', updatedAt: '2027-01-01T00:00:00.000Z' } as TrackWrite, row.fileBytes);
		await pullTracks(api()!, 'user-a');
		expect(record(t.id)).toMatchObject({ deleted: true, pending: true });
	});

	it('deleting a synced track sends the tombstone, and the record goes when the server has it', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		await syncNow();
		await tracks.deleteTrack(t.id);
		expect(record(t.id)).toMatchObject({ deleted: true, pending: true });
		await syncNow();
		// A body the server takes even when it never held the track: a create as a tombstone.
		expect(server.trackPuts.at(-1)).toEqual({
			name: 'Climb', source: 'RECORDED', addedAt: new Date(t.addedAt).toISOString(), startedAt: null, endedAt: null,
			distanceM: 0, ascentM: null, movingS: null, bbox: null, line: null, terrain: null, updatedAt: record(t.id)?.updatedAt ?? expect.any(String), deleted: true
		});
		expect(record(t.id)).toBeUndefined();
		expect(server.rows.get(t.id)!.track.deleted).toBe(true);
		expect(server.objects.size).toBe(0);
	});

	describe('a hike deleted before its line has come down', () => {
		/** The account's hike is here and its line is not; then the hike is deleted, and the line arrives, made at `updatedAt`. */
		async function deletedFirst(source: 'RECORDED' | 'IMPORTED', updatedAt: string) {
			journalLoaded.set(true);
			const [hikeId, id] = [crypto.randomUUID(), crypto.randomUUID()];
			server.hikeRows.set(hikeId, { owner: 'user-a', revision: 1, body: {
				routeId: null, title: 'Kloof', description: '', hideEnds: false, trackId: id, date: '2026-12-01', notes: '', visibility: 'PRIVATE',
				notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null, updatedAt: '2026-12-01T10:00:00Z', deleted: false
			} as unknown as HikeWrite });
			await signInAs('a');
			await syncNow();
			expect(get(hikes).get(hikeId)).toMatchObject({ trackId: id, deleted: false });
			expect(record(id)).toBeUndefined();
			await deleteHikeAndLine(get(hikes).get(hikeId)!);
			server.store('user-a', id, { name: 'Kloof', source, addedAt: '2026-12-01T10:00:00Z', startedAt: '2026-12-01T08:00:00Z',
				endedAt: '2026-12-01T10:00:00Z', distanceM: 900, updatedAt, deleted: false }, 1);
			await pullTracks(api()!, 'user-a');
			return id;
		}

		it.each([
			['RECORDED', '2026-12-01T10:00:00Z'], ['IMPORTED', '2026-12-01T10:00:00Z'],
			// The phone it was made on has its clock ahead of this one's.
			['RECORDED', '2027-01-01T10:00:00Z']
		] as const)('takes the line with it: %s, made %s, it is no hike and no route, and the account is told', async (source, updatedAt) => {
			const id = await deletedFirst(source, updatedAt);
			await adoptRecordings(Date.now());
			expect(await adoptRecordings(Date.now() + 11 * 60_000)).toEqual({ adopted: 0 });
			expect([...get(hikes).values()].filter((h) => !h.deleted)).toEqual([]);
			expect(get(ownRoutes)).toEqual([]);
			expect(get(tracks.savedTracks)).toEqual([]);
			expect(record(id)).toMatchObject({ deleted: true, pending: true, owner: 'user-a' });

			await syncNow();
			expect(server.trackPuts).toMatchObject([{ deleted: true, distanceM: 0, line: null }]);
			expect(server.rows.get(id)!.track.deleted).toBe(true);
			expect(record(id)).toBeUndefined();
			expect(get(syncState).status).toBe('idle');
		});
	});

	it('a refused track keeps its points, shows why, and is tried again on the next sign-in', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([{ ...climb, name: 'x'.repeat(130) }], 'recorded');
		// The track's name goes up cut to the server's limit, so this one is accepted.
		await syncNow();
		expect(record(t.id)).toMatchObject({ pending: false });

		// The id is someone else's.
		const [u] = await tracks.addTracks([climb], 'recorded');
		server.store('user-b', u.id, { name: 'B', source: 'RECORDED', addedAt: '2026-12-01T08:00:00Z', distanceM: 1,
			updatedAt: '2026-12-01T08:00:00Z', deleted: false }, 1);
		await syncNow();
		expect(record(u.id)).toMatchObject({ pending: false, syncError: 'This track id is already in use.', segments: climb.segments });
		await requeueRefused('user-a');
		expect(record(u.id)).toMatchObject({ pending: true });
	});

	it('a hike pointing at a track still uploading syncs without error', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		server.net.r2Put = 503;
		const h = await logHike({ routeId: null, date: '2026-12-21', notes: '', title: 'Walk', trackId: t.id });
		await syncNow();
		expect(get(hikes).get(h.id)).toMatchObject({ pending: false, trackId: t.id });
		expect(get(hikes).get(h.id)).not.toHaveProperty('syncError');
		expect(server.hikeRows.get(h.id)!.body.trackId).toBe(t.id);
		expect(record(t.id)).toMatchObject({ pending: true, uploaded: false });
		// Tracks go first: their push ran (and failed) before the hike's.
		expect(server.log.indexOf(`r2put:${t.id}`)).toBeLessThan(server.log.indexOf(`hike:${h.id}`));
	});
	it('a track the server answers 500 backs off; the other tracks and the hikes still go up', async () => {
		await signInAs('a');
		const [bad, good] = await tracks.addTracks([climb, { ...climb, name: 'Other' }], 'recorded');
		server.net.failTrackPut.add(bad.id);
		const h = await logHike({ routeId: 'r-1', date: '2026-12-21', notes: '' });
		await syncNow();
		expect(server.log).toContain(`hike:${h.id}`);
		expect(get(hikes).get(h.id)).toMatchObject({ pending: false });
		expect(record(bad.id)).toMatchObject({ pending: true, attempts: 1 });
		expect(record(bad.id)!.nextTryAt).toBe(Date.now() + 30_000);
		expect(record(good.id)).toMatchObject({ pending: false, uploaded: true });
		expect(get(syncState).status).toBe('idle');
	});

	it('an unexpected failure in the track phase still pushes the hikes, then reports an error', async () => {
		await signInAs('a');
		const [t] = await tracks.addTracks([climb], 'recorded');
		server.net.garbleTrackPut.add(t.id);
		const h = await logHike({ routeId: 'r-1', date: '2026-12-21', notes: '' });
		await syncNow();
		server.net.garbleTrackPut.delete(t.id);
		expect(server.log).toContain(`hike:${h.id}`);
		expect(get(hikes).get(h.id)).toMatchObject({ pending: false });
		expect(get(syncState).status).toBe('error');
	});
});

describe('figures an older build measured', () => {
	/** A synced hike and its track, with the figures an older build gave them. */
	async function oldHike(over: Partial<tracks.SavedTrack> = {}) {
		await signInAs('a');
		// A fix every five seconds: enough to measure, and quick to store.
		const whole = syntheticWalk();
		const thin = <T,>(all: T[][]) => all.map((s) => s.filter((_, i) => i % 5 === 0 || i === s.length - 1));
		const w = { ...whole, segments: thin(whole.segments), ground: thin(whole.ground) };
		const [t] = await tracks.addTracks([{ name: 'Walk', segments: w.segments, marks: [] }], 'recorded');
		await tracks.applyServerTrack(t.id, (c) => c && {
			...c, mapHeights: w.ground, heightsFrom: 'map', terrain: 1, distanceM: 6305, ascentM: 19452, movingS: 4030, ...over
		});
		const hike = await logHike({ routeId: null, title: 'Walk', date: '2026-12-21', notes: '', trackId: t.id });
		const right = await makeSummary(hike, record(t.id)!);
		const wrong = { ...right, pace: 0.07, actual: { ...right.actual, distanceM: 6305, ascentM: 19452, terrain: undefined } };
		hikes.update((m) => new Map(m).set(hike.id, { ...hike, summary: wrong }));
		return { w, track: record(t.id)!, hike, right };
	}
	const near = (got: number, want: number) => expect(Math.abs(got - want) / want).toBeLessThan(0.03);

	it('are put right once, after a sync, on the account too, with nothing else touched', async () => {
		const { w, track, hike, right } = await oldHike();
		await syncNow();
		const t = record(track.id)!;
		near(t.distanceM, w.truth.distanceM);
		near(t.ascentM!, w.truth.ascentM);
		near(t.movingS!, w.truth.movingS);
		expect(t).toMatchObject({ pending: false, updatedAt: track.updatedAt, name: 'Walk' });
		const row = server.rows.get(t.id)!.track;
		expect([row.distanceM, row.ascentM, row.updatedAt]).toEqual([t.distanceM, t.ascentM, track.updatedAt]);
		const h = get(hikes).get(hike.id)!;
		expect(h).toMatchObject({ pending: false, updatedAt: hike.updatedAt, title: 'Walk' });
		expect(h.summary).toMatchObject({ actual: right.actual, pace: right.pace });
		expect(server.hikeRows.get(hike.id)!.body).toMatchObject({ updatedAt: hike.updatedAt, summary: { actual: right.actual } });
		// The points went up once, and nothing goes up again.
		expect(trackLog().filter((l) => l.startsWith('r2put'))).toHaveLength(1);
		const sent = [server.trackPuts.length, server.hikePuts.length];
		await syncNow();
		await syncNow();
		expect([server.trackPuts.length, server.hikePuts.length]).toEqual(sent);
	});

	it('are left alone when they are right, whatever order the account gives them back in', async () => {
		const { hike, right, track } = await oldHike();
		const actual = Object.fromEntries(Object.entries(right.actual).reverse()) as unknown as typeof right.actual;
		hikes.update((m) => new Map(m).set(hike.id, { ...hike, summary: { ...right, actual: { ...actual, distanceM: right.actual.distanceM! + 0.4 } } }));
		await syncNow();
		expect(server.hikePuts).toHaveLength(1);
		expect(record(track.id)!.measuredOn).toBe(103);
		expect(get(hikes).get(hike.id)!.summary!.actual.terrain).toBe(103);
	});

	it("never undo what another phone changed", async () => {
		const { hike, track } = await oldHike();
		// Both were changed elsewhere since: this phone's copies are stale and waiting for nothing.
		await syncNow();
		const later = '2026-12-22T09:00:00.000Z';
		const row = server.hikeRows.get(hike.id)!;
		const theirs = { ...row.body, title: 'Theirs', hideEnds: true, updatedAt: later };
		server.store('user-a', track.id, { ...server.trackPuts[0], name: 'Theirs', updatedAt: later }, 9);
		server.hikeRows.set(hike.id, { ...row, body: theirs, revision: 50 });
		await tracks.applyServerTrack(track.id, (c) => c && { ...c, distanceM: 6305 });
		await syncNow();
		expect(server.hikeRows.get(hike.id)!.body).toMatchObject({ title: 'Theirs', hideEnds: true, updatedAt: later });
		expect(get(hikes).get(hike.id)).toMatchObject({ title: 'Theirs', hideEnds: true, updatedAt: later });
		expect(server.rows.get(track.id)!.track).toMatchObject({ name: 'Theirs', updatedAt: later });
		expect(record(track.id)!.distanceM).toBeGreaterThan(8000);
	});

	it("wait for the map's heights: the phone's own are no better than what is kept", async () => {
		const { hike, track } = await oldHike({ heightsFrom: undefined, mapHeights: undefined, terrain: undefined });
		await syncNow();
		expect(record(track.id)!.distanceM).toBe(6305);
		expect(get(hikes).get(hike.id)!.summary!.actual.distanceM).toBe(6305);
	});

	describe('from terrain that has been put right since', () => {
		const flat = (m: number) => {
			const v = (m + 10000) * 10;
			return async () => ({ size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) });
		};
		afterEach(() => { map.edition = 1; map.published = true; map.read = async () => null; });

		it('are read again once from the terrain here, on the account and in the hike too, though measured already', async () => {
			const { hike, track } = await oldHike();
			await syncNow();
			expect(record(track.id)!.ascentM).toBeGreaterThan(100);
			map.edition = 2;
			map.read = flat(700);
			await syncNow();
			expect(record(track.id)).toMatchObject({ ascentM: 0, terrain: 2, measuredOn: 203, pending: false, updatedAt: track.updatedAt });
			expect(server.rows.get(track.id)!.track).toMatchObject({ ascentM: 0, updatedAt: track.updatedAt });
			expect(get(hikes).get(hike.id)).toMatchObject({ pending: false, updatedAt: hike.updatedAt, summary: { actual: { ascentM: 0 } } });
			expect(server.hikeRows.get(hike.id)!.body).toMatchObject({ summary: { actual: { ascentM: 0, terrain: 203 } } });
			expect(server.rows.get(track.id)!.track.terrain).toBe(203);
			const sent = [server.trackPuts.length, server.hikePuts.length];
			map.read = async () => { throw new Error('read twice'); };
			await syncNow();
			expect([server.trackPuts.length, server.hikePuts.length]).toEqual(sent);
		});

		it('never undo what another phone changed', async () => {
			const { track } = await oldHike();
			await syncNow();
			const later = '2026-12-22T09:00:00.000Z';
			server.store('user-a', track.id, { ...server.trackPuts[0], name: 'Theirs', updatedAt: later }, 9);
			map.edition = 2;
			map.read = flat(700);
			// Read again on a stale copy (My tracks opened before the sync): the account's newer one stands.
			await tracks.giveHeights(track.id, Object.assign(map.read, { edition: 2, published: true }));
			expect(record(track.id)!.updatedAt).toBe(track.updatedAt);
			await syncNow();
			expect(server.rows.get(track.id)!.track).toMatchObject({ name: 'Theirs', updatedAt: later });
			expect(record(track.id)).toMatchObject({ name: 'Theirs', updatedAt: later, pending: false });
		});

		/** The account as a device on the corrected map (edition 2) left it: the same versions, with a climb of 700 m. */
		async function corrected(over: Partial<tracks.SavedTrack> = {}) {
			map.published = false;
			const made = await oldHike(over);
			await syncNow();
			const { track, hike } = made;
			server.store('user-a', track.id, { ...server.trackPuts.at(-1)!, ascentM: 700, terrain: 203 } as TrackWrite, 9);
			const row = server.hikeRows.get(hike.id)!;
			const summary = row.body.summary as unknown as typeof made.right;
			const right = { ...summary, actual: { ...summary.actual, ascentM: 700, terrain: 203 } };
			server.hikeRows.set(hike.id, { ...row, body: { ...row.body, summary: right as never }, revision: 50 });
			server.trackPuts.length = server.hikePuts.length = 0;
			return made;
		}
		const theirs = (track: { id: string }, hike: { id: string }) => {
			expect(server.rows.get(track.id)!.track).toMatchObject({ ascentM: 700, terrain: 203 });
			expect(server.hikeRows.get(hike.id)!.body).toMatchObject({ summary: { actual: { ascentM: 700, terrain: 203 } } });
		};

		it.each([['older', 1], ['unknown', undefined]])('a phone on %s terrain sends no figures of its own', async (_, edition) => {
			const { track, hike } = await corrected();
			map.edition = edition;
			map.read = flat(300);
			await tracks.applyServerTrack(track.id, (c) => c && { ...c, terrain: undefined });
			await syncNow();
			await tracks.giveHeights(track.id, Object.assign(map.read, { edition, published: false }));
			await syncNow();
			expect([server.trackPuts.length, server.hikePuts.length]).toEqual([0, 0]);
			theirs(track, hike);
			expect(record(track.id)).toMatchObject({ ascentM: 700, measuredOn: 203 });
			expect(get(hikes).get(hike.id)!.summary!.actual.ascentM).toBe(700);
			// A change made here goes up with the figures the account has, and says which map they are of.
			await tracks.renameTrack(track.id, 'Mine');
			await syncNow();
			expect(server.rows.get(track.id)!.track).toMatchObject({ name: 'Mine', ascentM: 700, terrain: 203 });
		});

		it("a phone on older terrain that has yet to give a recording the map's heights keeps the account's figures", async () => {
			const { track, hike } = await corrected({ heightsFrom: undefined, mapHeights: undefined, terrain: undefined });
			await syncNow();
			// Renamed before that: what its figures are from still goes with them.
			await tracks.renameTrack(track.id, 'Mine');
			await syncNow();
			theirs(track, hike);
			await tracks.giveHeights(track.id, Object.assign(flat(300), { edition: 1, published: false }));
			expect(record(track.id)).toMatchObject({ heightsFrom: 'map', terrain: 1, ascentM: 700, measuredOn: 203, pending: false });
			await syncNow();
			theirs(track, hike);
		});

		it('a record that comes with the climb of older terrain is put right again', async () => {
			const { track, hike } = await oldHike();
			map.edition = 2;
			map.read = flat(700);
			await syncNow();
			expect(server.rows.get(track.id)!.track).toMatchObject({ ascentM: 0, terrain: 203 });
			// Another phone, not yet updated, renames both.
			const later = '2026-12-22T09:00:00.000Z';
			const { terrain: _t, ...put } = { terrain: null, ...server.trackPuts.at(-1)! };
			server.store('user-a', track.id, { ...put, name: 'Theirs', ascentM: 2287, updatedAt: later }, 9);
			const row = server.hikeRows.get(hike.id)!;
			const { terrain: _h, ...actual } = (row.body.summary as unknown as { actual: { terrain?: number } }).actual;
			const summary = { ...(row.body.summary as object), actual: { ...actual, ascentM: 2287 } };
			server.hikeRows.set(hike.id, { ...row, body: { ...row.body, title: 'Theirs', updatedAt: later, summary: summary as never }, revision: 50 });
			await syncNow();
			expect(server.rows.get(track.id)!.track).toMatchObject({ name: 'Theirs', ascentM: 0, terrain: 203, updatedAt: later });
			expect(server.hikeRows.get(hike.id)!.body).toMatchObject({ title: 'Theirs', updatedAt: later, summary: { actual: { ascentM: 0, terrain: 203 } } });
			const sent = [server.trackPuts.length, server.hikePuts.length];
			await syncNow();
			await syncNow();
			expect([server.trackPuts.length, server.hikePuts.length]).toEqual(sent);
		});

		it("heights an older phone read while a newer map's went to the account give way to them", async () => {
			const { track, hike } = await corrected({ source: 'imported' });
			const later = '2026-12-22T09:00:00.000Z';
			server.store('user-a', track.id, { ...server.rows.get(track.id)!.track, updatedAt: later }, 9);
			// Waiting with its file unsent, from before: storage is down for this sync.
			await tracks.applyServerTrack(track.id, (c) => c && { ...c, pending: true, uploaded: false, nextTryAt: Date.now() + 60_000 });
			await syncNow();
			expect(record(track.id)).toMatchObject({ ascentM: 700, measuredOn: 203, updatedAt: later, pending: false });
			theirs(track, hike);
		});

		it('figures of newer terrain than this app knows are left alone', async () => {
			const { track, hike } = await corrected();
			map.edition = 1;
			map.published = true;
			map.read = flat(300);
			await syncNow();
			await syncNow();
			expect([server.trackPuts.length, server.hikePuts.length]).toEqual([0, 0]);
			theirs(track, hike);
		});

		it.each([['older', 1, false], ['the corrected', 2, true]] as const)(
			"a drawn track's old points on a second device, on %s terrain, do not undo the hike put right", async (_, edition, published) => {
				// The points hold the heights of the old map, and this device was never told they are the map's.
				const { track, hike, w } = await corrected({ heightsFrom: undefined, mapHeights: undefined, terrain: undefined, source: 'imported' });
				const segments = w.segments.map((s, i) => s.map((p, k): typeof p => [p[0], p[1], k === 9 ? 4100 : w.ground[i][k], p[3]]));
				await tracks.applyServerTrack(track.id, (c) => c && { ...c, segments });
				map.edition = edition;
				map.published = published;
				// The terrain cannot be read yet.
				await syncNow();
				expect(server.hikePuts).toHaveLength(0);
				theirs(track, hike);
				expect(record(track.id)!.heightsFrom).toBe('map');
				expect(Math.max(...record(track.id)!.segments.flat().map((p) => p[2]!))).toBeLessThan(3500);
				if (published) return;
				map.read = flat(300);
				await syncNow();
				expect(server.hikePuts).toHaveLength(0);
				theirs(track, hike);
			});

		/** Two phones on one account, taking turns: each keeps its own copy of the track, the hike and how far it has read. */
		function twoPhones(track: { id: string }, hike: { id: string }) {
			const keys = ['trackCursor:user-a', 'syncCursor:user-a'];
			const take = async () => ({ t: record(track.id)!, h: get(hikes).get(hike.id)!, meta: await Promise.all(keys.map((k) => getMeta<unknown>(k))) });
			return {
				take,
				put: async (d: Awaited<ReturnType<typeof take>>) => {
					await tracks.applyServerTrack(track.id, () => structuredClone(d.t));
					await replaceAll({ hikes: [structuredClone(d.h)], routeNotes: [] });
					for (const [i, k] of keys.entries()) await setMeta(k, d.meta[i] ?? 0);
				}
			};
		}
		/** Eight rounds of the two syncing in turn; how many tracks and hikes were sent, and the climbs the account had. */
		async function rounds(track: { id: string }, hike: { id: string }, a: (t: tracks.SavedTrack) => tracks.SavedTrack, b: (t: tracks.SavedTrack) => tracks.SavedTrack) {
			const { take, put } = twoPhones(track, hike);
			const now = await take();
			const phones = [{ ...now, t: a(now.t) }, { ...now, t: b(now.t) }];
			server.trackPuts.length = server.hikePuts.length = 0;
			const climbs: (number | null)[] = [];
			for (let round = 0; round < 8; round++) {
				await put(phones[round % 2]);
				await syncNow();
				phones[round % 2] = await take();
				climbs.push(server.rows.get(track.id)!.track.ascentM);
			}
			return { tracks: server.trackPuts.length, hikes: server.hikePuts.length, climbs };
		}
		const steps = (t: tracks.SavedTrack, up: number) => t.segments.map((s) => s.map((_, i) => 700 + (up * i) / s.length));

		it('two phones on the same map never take turns to overwrite each other, though one lost signal while it read', async () => {
			const { track, hike } = await oldHike({ heightsFrom: undefined, mapHeights: undefined, terrain: undefined });
			await syncNow();
			map.edition = 2;
			let tiles = 0;
			const losing = async () => { if (tiles++ > 0) throw new Error('no signal'); return flat(700)(); };
			await tracks.giveHeights(track.id, Object.assign(losing, { edition: 2, published: true }));
			expect(tiles).toBeGreaterThan(1);
			// Half a read is none: nothing kept, nothing to send, and the next try reads it all.
			expect(record(track.id)).toMatchObject({ pending: false, ascentM: track.ascentM });
			expect(record(track.id)!.heightsFrom).toBeUndefined();
			map.read = flat(700);
			const full = (t: tracks.SavedTrack): tracks.SavedTrack => ({ ...t, heightsFrom: 'map', terrain: 2, mapHeights: steps(t, 400) });
			const sent = await rounds(track, hike, (t) => t, full);
			expect(sent.tracks).toBeLessThanOrEqual(1);
			expect(sent.hikes).toBeLessThanOrEqual(1);
		});

		it('the account keeps the first figures of a map, whatever another phone on that map makes of its own heights', async () => {
			const { track, hike } = await oldHike();
			map.edition = 2;
			map.read = flat(700);
			const own = (up: number) => (t: tracks.SavedTrack): tracks.SavedTrack => ({ ...t, heightsFrom: 'map', terrain: 2, mapHeights: steps(t, up) });
			map.published = false;
			await syncNow();
			map.published = true;
			const sent = await rounds(track, hike, own(300), own(0));
			expect([sent.tracks, sent.hikes]).toEqual([1, 1]);
			expect(new Set(sent.climbs).size).toBe(1);
			expect(tracks.trackFacts(record(track.id)!).climb).toBe(`${sent.climbs[0]} m up`);
		});

		it.each([['compares to the millisecond', false], ['does not, and refuses it', true]])(
			'a phone whose clock runs fast sends a climb put right once, to a server that %s', async (_, micros) => {
				server.net.clock = '2026-12-20T09:00:00.123456Z';
				server.net.micros = micros;
				map.published = false;
				const { track, hike } = await oldHike();
				await syncNow();
				expect(server.rows.get(track.id)!.track.updatedAt).toBe(server.net.clock);
				map.edition = 2;
				map.published = true;
				map.read = flat(700);
				const right = (t: tracks.SavedTrack): tracks.SavedTrack => ({ ...t, terrain: 2, mapHeights: steps(t, 300) });
				const sent = await rounds(track, hike, right, right);
				// A refusal is this phone's to remember: the other finds out for itself.
				expect(sent.tracks).toBeLessThanOrEqual(micros ? 2 : 1);
				expect(sent.hikes).toBeLessThanOrEqual(micros ? 2 : 1);
				expect(tracks.trackFacts(record(track.id)!).climb).toMatch(/^\d{3} m up$/);
				if (!micros) {
					expect(server.rows.get(track.id)!.track).toMatchObject({ terrain: 203, ascentM: sent.climbs[0] });
					expect(sent.climbs[0]).toBeLessThan(1000);
					expect((server.hikeRows.get(hike.id)!.body.summary as unknown as { actual: object }).actual).toMatchObject({ terrain: 203 });
					return;
				}
				// The copy there changes: worth another try.
				server.net.clock = null;
				server.net.micros = false;
				const row = server.rows.get(track.id)!.track;
				server.store('user-a', track.id, { ...row, updatedAt: '2026-12-20T09:00:00.200Z' }, 9);
				await syncNow();
				expect(server.rows.get(track.id)!.track).toMatchObject({ terrain: 203 });
			});

		it('a refused climb is not sent again after a restart either', async () => {
			server.net.clock = '2026-12-20T09:00:00.123456Z';
			server.net.micros = true;
			const { track } = await oldHike();
			map.edition = 2;
			map.read = flat(700);
			await syncNow();
			await tracks.resetTracksForTests();
			server.trackPuts.length = server.hikePuts.length = 0;
			await syncNow();
			await syncNow();
			expect([server.trackPuts.length, server.hikePuts.length]).toEqual([0, 0]);
			expect(tracks.trackFacts(record(track.id)!).climb).toBe('0 m up');
		});

		it('a track the map has no terrain for is asked about once', async () => {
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

		it.each([['a newer', 1, 0], ['an older', -1, 1]])('figures measured in %s way than this app\'s are left alone, or put right once', async (_, by, puts) => {
			const { track, hike } = await corrected();
			const row = server.rows.get(track.id)!.track;
			const mark = tracks.figuresMark({ heightsFrom: 'map', terrain: 2 }) + by;
			server.store('user-a', track.id, { ...row, terrain: mark }, 9);
			const h = server.hikeRows.get(hike.id)!;
			const s = h.body.summary as unknown as { actual: object };
			server.hikeRows.set(hike.id, { ...h, revision: 60, body: { ...h.body, summary: { ...s, actual: { ...s.actual, terrain: mark } } as never } });
			map.edition = 2;
			map.published = true;
			map.read = flat(700);
			for (let i = 0; i < 3; i++) await syncNow();
			expect([server.trackPuts.length, server.hikePuts.length]).toEqual([puts, puts]);
		});

		it("the file says its heights are the map's, and which map's, to the next device", async () => {
			await signInAs('a');
			const [t] = await tracks.addTracks([{ ...climb, segments: climb.segments.map((s) => s.map((p): typeof p => [p[0], p[1], null, p[3]])) }], 'imported');
			map.edition = 2;
			await tracks.giveHeights(t.id, Object.assign(flat(700), { edition: 2, published: true }));
			await syncNow();
			await tracks.applyServerTrack(t.id, () => null);
			await setMeta('trackCursor:user-a', 0);
			await syncNow();
			expect(record(t.id)).toMatchObject({ heightsFrom: 'map', terrain: 2, measuredOn: 203, pending: false });
			expect(record(t.id)!.segments[0][0][2]).toBe(700);
		});
	});

	it('are not put right without the account having been read first', async () => {
		const { track } = await oldHike();
		server.net.down = true;
		await syncNow();
		expect(record(track.id)!.distanceM).toBe(6305);
	});
});
