import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { syncNow } from './sync';
import { configureSession, signIn, signOut, type StoredSession, type TokenStorage } from '$lib/account/session';
import { replaceAll, routeNotes, setRouteNotes, setClockForTests, visibleRouteNotes, viewer, hydrate } from '$lib/journal/store';
import { getAllRouteNotes, putRouteNotes, resetDbForTests, setMeta } from '$lib/journal/db';
import { hydrateOutbox } from '$lib/reports/outbox';
import type { components } from '$lib/api/schema';

type ServerNote = components['schemas']['RouteNote'];
type NoteWrite = components['schemas']['RouteNoteWrite'];

const BASE = 'http://srv';
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const USERS: Record<string, { id: string; displayName: string; initials: string }> = {
	a: { id: 'user-a', displayName: 'Anele', initials: 'A' },
	b: { id: 'user-b', displayName: 'Bongi', initials: 'B' }
};

/** A server that keeps route notes (and has no hikes or tracks to speak of). */
function fakeServer(opts: { notes?: boolean } = {}) {
	const rows = new Map<string, { owner: string; note: ServerNote }>();
	const puts: { user: string; routeId: string; body: NoteWrite }[] = [];
	let revision = 0;
	const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const req = input instanceof Request ? input : new Request(input, init);
		const url = new URL(req.url);
		const p = url.pathname;
		if (p === '/api/v1/auth/login') {
			const { email } = await req.json();
			const key = String(email)[0];
			return json({ accessToken: `tok-${key}`, accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: `r-${key}` });
		}
		if (p === '/api/v1/auth/logout') return new Response(null, { status: 204 });
		const user = USERS[(req.headers.get('Authorization') ?? '').replace('Bearer tok-', '')];
		if (!user) return json({ detail: 'Sign in again.' }, 401);
		if (p === '/api/v1/me') return json({ ...user, role: 'USER' });
		if (p === '/api/v1/hikes') return json({ hikes: [], next: 0, hasMore: false });
		if (p === '/api/v1/tracks') return json({ tracks: [], next: 0, hasMore: false });
		if (opts.notes === false) return json({ detail: 'Not found' }, 404);
		const m = p.match(/^\/api\/v1\/route-notes\/(.+)$/);
		if (m && req.method === 'PUT') {
			const routeId = decodeURIComponent(m[1]);
			const body = (await req.json()) as NoteWrite;
			puts.push({ user: user.id, routeId, body });
			if (routeId === 'bad') return json({ title: 'Bad Request', status: 400, detail: 'That route does not exist.' }, 400);
			const key = `${user.id}/${routeId}`;
			const existing = rows.get(key);
			if (existing && Date.parse(existing.note.updatedAt) > Date.parse(body.updatedAt)) return json(existing.note);
			const note: ServerNote = { routeId, notes: body.notes, plan: body.plan ?? null, updatedAt: body.updatedAt, revision: ++revision };
			rows.set(key, { owner: user.id, note });
			return json(note);
		}
		if (p === '/api/v1/route-notes' && req.method === 'GET') {
			const since = Number(url.searchParams.get('since') ?? 0);
			const mine = [...rows.values()].filter((r) => r.owner === user.id && r.note.revision > since)
				.map((r) => r.note).sort((x, y) => x.revision - y.revision);
			return json({ notes: mine, next: mine.length ? mine[mine.length - 1].revision : since, hasMore: false });
		}
		return json({ detail: 'Not found' }, 404);
	}) as typeof fetch;
	return { f, rows, puts };
}

function memoryStorage(): TokenStorage {
	let v: StoredSession | null = null;
	return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
}

let tick = 0;
beforeEach(async () => {
	tick = 0;
	setClockForTests(() => new Date(Date.parse('2026-12-22T08:00:00.000Z') + 1000 * tick++).toISOString());
	await resetDbForTests();
	await new Promise<void>((resolve, reject) => {
		const req = indexedDB.deleteDatabase('kaapspoor');
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
	await hydrateOutbox();
	await replaceAll({ hikes: [], routeNotes: [] });
});
afterEach(() => setClockForTests(null));

describe('route notes sync', () => {
	it('signed in, a note is sent to the account and marked sent', async () => {
		const server = fakeServer();
		configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
		await signIn('a@example.com', 'a-long-password');
		await setRouteNotes('r1', 'Start before 7', { main: 'r1', reversed: false });
		await syncNow();
		expect(server.puts).toHaveLength(1);
		expect(server.puts[0]).toMatchObject({ user: 'user-a', routeId: 'r1', body: { notes: 'Start before 7', plan: { main: 'r1', reversed: false } } });
		const n = get(routeNotes).get('r1')!;
		expect(n.pending).toBe(false);
		expect(n.owner).toBe('user-a');
		await syncNow();
		expect(server.puts).toHaveLength(1); // nothing new to send
	});

	it('a new phone gets the notes back from the account', async () => {
		const server = fakeServer();
		configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
		await signIn('a@example.com', 'a-long-password');
		await setRouteNotes('r1', 'Water at the second stream');
		await syncNow();
		await signOut();
		// A new phone: nothing on it, and no record of what it has read.
		await replaceAll({ hikes: [], routeNotes: [] });
		await setMeta('noteCursor:user-a', 0);
		await signIn('a@example.com', 'a-long-password');
		await syncNow();
		expect(get(routeNotes).get('r1')?.notes).toBe('Water at the second stream');
		expect((await getAllRouteNotes()).map((n) => n.routeId)).toEqual(['r1']);
	});

	it("one account's notes never show to, or upload as, the next person on the phone", async () => {
		const server = fakeServer();
		configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
		await signIn('a@example.com', 'a-long-password');
		viewer.set('user-a');
		await setRouteNotes('r1', "Anele's plan");
		await syncNow();
		await signOut();
		viewer.set('user-b');
		await signIn('b@example.com', 'a-long-password');
		expect(get(visibleRouteNotes).get('r1')).toBeUndefined();
		await syncNow();
		expect(server.puts.filter((x) => x.user === 'user-b')).toHaveLength(0);
		viewer.set(null);
	});

	it('a refused note keeps its text and the reason, and is not sent again until edited', async () => {
		const server = fakeServer();
		configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
		await signIn('a@example.com', 'a-long-password');
		await setRouteNotes('bad', 'kept');
		await syncNow();
		const n = get(routeNotes).get('bad')!;
		expect(n).toMatchObject({ notes: 'kept', pending: false, syncError: 'That route does not exist.' });
		await syncNow();
		expect(server.puts).toHaveLength(1);
	});

	it('a server without route notes yet changes nothing and is no sync error', async () => {
		const server = fakeServer({ notes: false });
		configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
		await signIn('a@example.com', 'a-long-password');
		await setRouteNotes('r1', 'waits');
		await syncNow();
		const n = get(routeNotes).get('r1')!;
		expect(n.pending).toBe(true);
		expect(n.syncError).toBeUndefined();
	});

	it('notes written before this build upload, and a newer one is never overwritten by the account', async () => {
		const server = fakeServer();
		configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
		await signIn('a@example.com', 'a-long-password');
		// The account already has a note on r1, written earlier on another phone.
		await setRouteNotes('r1', 'from the other phone');
		await syncNow();
		expect(server.rows.size).toBe(1);
		// This phone has notes from an older build: no owner, no pending flag. The one on r1 is newer.
		await replaceAll({ hikes: [], routeNotes: [] });
		await putRouteNotes({ routeId: 'r1', notes: 'legacy, newer', updatedAt: '2026-12-22T09:00:00.000Z' });
		await putRouteNotes({ routeId: 'r2', notes: 'legacy only here', updatedAt: '2026-12-01T00:00:00.000Z' });
		await setMeta('noteCursor:user-a', 0);
		await hydrate();
		await syncNow();
		expect(get(routeNotes).get('r1')?.notes).toBe('legacy, newer');
		expect(server.rows.get('user-a/r1')!.note.notes).toBe('legacy, newer');
		expect(server.rows.get('user-a/r2')!.note.notes).toBe('legacy only here');
	});

	it('an older legacy note gives way to the newer one on the account', async () => {
		const server = fakeServer();
		configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
		await signIn('a@example.com', 'a-long-password');
		await setRouteNotes('r1', 'newer on the account');
		await syncNow();
		await replaceAll({ hikes: [], routeNotes: [] });
		await putRouteNotes({ routeId: 'r1', notes: 'legacy, older', updatedAt: '2026-01-01T00:00:00.000Z' });
		await setMeta('noteCursor:user-a', 0);
		await hydrate();
		await syncNow();
		expect(get(routeNotes).get('r1')?.notes).toBe('newer on the account');
	});
});
