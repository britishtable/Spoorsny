import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import type { Hike } from '$lib/data/types';
import { api, configureSession, signIn, signOut, type StoredSession, type TokenStorage } from '$lib/account/session';
import { replaceAll, setClockForTests, viewer } from '$lib/journal/store';
import { resetDbForTests } from '$lib/journal/db';
import * as photos from '$lib/photos/store';
import type { PreparedPhoto } from '$lib/photos/prepare';
import * as visits from './store';
import { pullVisits, pushVisits } from './sync';

type ServerVisit = components['schemas']['Visit'];
type VisitWrite = components['schemas']['VisitWrite'];

const BASE = 'http://srv';
const HUT = 'cape-town/kings-blockhouse';
const PEAK = 'cape-town/devils-peak';
const USERS: Record<string, { id: string; displayName: string; initials: string }> = {
  a: { id: 'user-a', displayName: 'Anele', initials: 'A' },
  b: { id: 'user-b', displayName: 'Bongi', initials: 'B' },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status: number, detail: string) => json({ status, detail }, status);

/** The visit endpoints, with the server's rules that the phone leans on. */
function fakeServer() {
  const rows = new Map<string, { owner: string; visit: ServerVisit }>();
  let revision = 0;
  const log: string[] = [];
  const puts: VisitWrite[] = [];
  const net = { down: false, fail: 0 };

  /** Writes a row as the server would hold it; for a hike's visit, pass hikeId. */
  function store(owner: string, id: string, w: Partial<VisitWrite> & { hikeId?: string | null }): ServerVisit {
    const fromHike = (w.hikeId ?? null) !== null;
    const visit: ServerVisit = {
      id, landmarkId: w.landmarkId ?? HUT, hikeId: w.hikeId ?? null,
      visitedOn: w.deleted || fromHike ? null : (w.visitedOn ?? null),
      description: w.deleted || fromHike ? '' : (w.description ?? ''),
      visibility: fromHike ? null : (w.visibility ?? 'FRIENDS'),
      updatedAt: w.updatedAt ?? '2026-12-21T09:00:00.000Z', deleted: w.deleted ?? false, revision: ++revision,
    };
    rows.set(id, { owner, visit });
    return visit;
  }

  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    if (net.down) throw new TypeError('Failed to fetch');
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === '/api/v1/auth/login') {
      const { email } = await req.json();
      const k = String(email)[0];
      return json({ accessToken: `tok-${k}`, accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: `r-${k}` });
    }
    if (p === '/api/v1/auth/logout') return new Response(null, { status: 204 });
    const user = USERS[(req.headers.get('Authorization') ?? '').replace('Bearer tok-', '')];
    if (!user) return json({ detail: 'Sign in again.' }, 401);
    if (p === '/api/v1/me') return json({ ...user, role: 'USER' });

    const m = p.match(/^\/api\/v1\/visits\/([^/]+)$/);
    if (m && req.method === 'PUT') {
      const id = m[1];
      const w = (await req.json()) as VisitWrite;
      log.push(`put:${id}`);
      puts.push(w);
      if (net.fail) return json({ detail: 'Broken' }, net.fail);
      const row = rows.get(id);
      if (row && row.owner !== user.id) return problem(409, 'This visit id is already in use.');
      if (row && row.visit.hikeId !== null) {
        if (!w.deleted) return problem(400, 'This place was ticked by your hike. Remove the tick, or tick it yourself.');
        return json(row.visit.deleted ? row.visit : store(user.id, id, { ...w, hikeId: row.visit.hikeId }));
      }
      if (row && (row.visit.deleted || (!w.deleted && Date.parse(row.visit.updatedAt) > Date.parse(w.updatedAt)))) {
        return json(row.visit);
      }
      if (w.deleted) {
        if (!row) return json({ id, landmarkId: w.landmarkId, hikeId: null, visitedOn: null, description: '', visibility: w.visibility ?? null, updatedAt: w.updatedAt, deleted: true, revision: 0 });
        return json(store(user.id, id, w));
      }
      if ((w.description ?? '').length > 500) return problem(400, 'A description can be at most 500 characters.');
      const other = [...rows.entries()].find(([k, r]) =>
        k !== id && r.owner === user.id && r.visit.landmarkId === w.landmarkId && r.visit.hikeId === null && !r.visit.deleted);
      if (other) return problem(409, "You've already ticked this place.");
      return json(store(user.id, id, w));
    }
    if (p === '/api/v1/visits' && req.method === 'GET') {
      log.push('get');
      const since = Number(url.searchParams.get('since') ?? 0);
      const mine = [...rows.values()]
        .filter((r) => r.owner === user.id && r.visit.revision > since)
        .map((r) => r.visit)
        .sort((x, y) => x.revision - y.revision);
      return json({ visits: mine, next: mine.length ? mine[mine.length - 1].revision : since, hasMore: false });
    }
    return json({ detail: 'Not found' }, 404);
  }) as typeof fetch;

  return { f, rows, log, puts, net, store };
}

function memoryStorage(): TokenStorage {
  let v: StoredSession | null = null;
  return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
}

function hike(id: string, patch: Partial<Hike> = {}): Hike {
  return {
    id, routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-12-21',
    notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
    updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: 'user-a', pending: false, ...patch,
  };
}

const bytes = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' });
const prepared = (): PreparedPhoto => ({ full: bytes(1, 2, 3, 4), thumb: bytes(9, 8), width: 1600, height: 1200, takenAt: null, place: null });

let server: ReturnType<typeof fakeServer>;
let tick = 0;
const wipe = (name: string) => new Promise<void>((resolve, reject) => {
  const req = indexedDB.deleteDatabase(name);
  req.onsuccess = () => resolve();
  req.onerror = () => reject(req.error);
});
const record = (id: string) => get(visits.visitRecords).find((v) => v.id === id);
const client = () => api()!;
const byHand = (landmarkId = HUT, visitedOn: string | null = '2019-07') =>
  visits.tickByHand(landmarkId, { visitedOn, description: 'Windy', visibility: 'FRIENDS' });

/** A second phone of the same account: empty, with its own cursor. */
async function newPhone(): Promise<void> {
  await resetDbForTests();
  await wipe('kaapspoor');
  await visits.resetVisitsForTests();
  await wipe('spoorsny-visits');
  await photos.resetPhotosForTests();
  await wipe('spoorsny-photos');
  await replaceAll({ hikes: [hike('h1')], routeNotes: [] });
}

beforeEach(async () => {
  tick = 0;
  setClockForTests(() => new Date(Date.parse('2026-12-21T12:00:00.000Z') + 1000 * tick++).toISOString());
  await newPhone();
  server = fakeServer();
  vi.stubGlobal('fetch', server.f);
  configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
  await signIn('a@example.com', 'a-long-password');
  viewer.set('user-a');
});

afterEach(async () => {
  await signOut();
  viewer.set(null);
  setClockForTests(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('visits sync', () => {
  it('pushThenPullRoundTrips', async () => {
    const v = await byHand();
    await pushVisits(client(), 'user-a');
    expect(server.puts).toEqual([
      { landmarkId: HUT, visitedOn: '2019-07', description: 'Windy', visibility: 'FRIENDS', updatedAt: v.updatedAt, deleted: false },
    ]);
    expect(record(v.id)).toMatchObject({ pending: false, owner: 'user-a' });
    // Nothing more to send.
    await pushVisits(client(), 'user-a');
    expect(server.puts).toHaveLength(1);

    await newPhone();
    await pullVisits(client(), 'user-a');
    expect(record(v.id)).toEqual({
      id: v.id, landmarkId: HUT, hikeId: null, visitedOn: '2019-07', description: 'Windy', visibility: 'FRIENDS',
      updatedAt: v.updatedAt, deleted: false, owner: 'user-a', pending: false,
    });
    // The cursor moved: a second pull asks from where the first ended and changes nothing.
    const before = get(visits.visitRecords);
    await pullVisits(client(), 'user-a');
    expect(get(visits.visitRecords)).toEqual(before);
  });

  it('a tick made signed out is claimed when it goes up', async () => {
    viewer.set(null);
    const v = await byHand();
    expect(v.owner).toBeNull();
    viewer.set('user-a');
    await pushVisits(client(), 'user-a');
    expect(record(v.id)).toMatchObject({ owner: 'user-a', pending: false });
    expect(server.rows.get(v.id)?.owner).toBe('user-a');
  });

  it('aPulledTombstoneRemovesTheVisit', async () => {
    const v = await byHand();
    await pushVisits(client(), 'user-a');
    const photo = await photos.addPhoto({ visitId: v.id }, prepared(), null);
    // Removed on a second phone.
    server.store('user-a', v.id, { landmarkId: HUT, deleted: true, updatedAt: '2026-12-21T13:00:00.000Z' });

    await pullVisits(client(), 'user-a');

    expect(record(v.id)).toBeUndefined();
    expect(get(visits.beenIds).size).toBe(0);
    // Its photos are gone from this phone too, files and all.
    expect(get(photos.photoRecords).find((p) => p.id === photo.id)).toBeUndefined();
    expect(await photos.photoBlob(photo.id, 'full')).toBeUndefined();
  });

  it('a pulled tombstone removes the visit even when an edit waits here', async () => {
    const v = await byHand();
    await pushVisits(client(), 'user-a');
    server.store('user-a', v.id, { landmarkId: HUT, deleted: true, updatedAt: '2026-12-21T11:00:00.000Z' });
    await visits.updateVisit(v.id, { description: 'Edited on the mountain, later than the delete' });

    await pullVisits(client(), 'user-a');

    expect(record(v.id)).toBeUndefined();
  });

  it('anEditAfterATombstoneDoesNotReviveIt', async () => {
    const v = await byHand();
    await pushVisits(client(), 'user-a');
    const photo = await photos.addPhoto({ visitId: v.id }, prepared(), null);
    // Removed on a second phone; this one has had no signal since, and edits the visit.
    server.store('user-a', v.id, { landmarkId: HUT, deleted: true, updatedAt: '2026-12-21T11:00:00.000Z' });
    await visits.updateVisit(v.id, { description: 'Still here, I think' });

    await pushVisits(client(), 'user-a');

    // The server answered the edit with its tombstone, and the local record went.
    expect(server.rows.get(v.id)?.visit.deleted).toBe(true);
    expect(record(v.id)).toBeUndefined();
    expect(get(photos.photoRecords).find((p) => p.id === photo.id)).toBeUndefined();
    // Nothing is left to send, so nothing can bring it back.
    await pushVisits(client(), 'user-a');
    await pullVisits(client(), 'user-a');
    expect(record(v.id)).toBeUndefined();
    expect(server.rows.get(v.id)?.visit.deleted).toBe(true);
  });

  it('aPulledHikeVisitAppears', async () => {
    server.store('user-a', 'hv1', { landmarkId: PEAK, hikeId: 'h1' });
    await pullVisits(client(), 'user-a');
    expect(record('hv1')).toMatchObject({ landmarkId: PEAK, hikeId: 'h1', visitedOn: null, visibility: null, pending: false, owner: 'user-a' });
    expect(get(visits.beenIds)).toEqual(new Set([PEAK]));
    // Nothing is sent back for it.
    await pushVisits(client(), 'user-a');
    expect(server.puts).toEqual([]);
  });

  it('untickingAHikeVisitSendsATombstone', async () => {
    server.store('user-a', 'hv1', { landmarkId: PEAK, hikeId: 'h1' });
    await pullVisits(client(), 'user-a');
    await visits.untick('hv1');
    expect(get(visits.beenIds).size).toBe(0);

    await pushVisits(client(), 'user-a');

    expect(server.puts).toHaveLength(1);
    expect(server.puts[0]).toMatchObject({ landmarkId: PEAK, deleted: true });
    expect(server.rows.get('hv1')?.visit).toMatchObject({ deleted: true, hikeId: 'h1' });
    expect(record('hv1')).toBeUndefined();
  });

  it('a removed by-hand visit sends a tombstone and then leaves the phone', async () => {
    const v = await byHand();
    await pushVisits(client(), 'user-a');
    await visits.untick(v.id);
    expect(record(v.id)).toMatchObject({ deleted: true, pending: true });
    await pushVisits(client(), 'user-a');
    expect(server.rows.get(v.id)?.visit.deleted).toBe(true);
    expect(record(v.id)).toBeUndefined();
  });

  it('alreadyTickedElsewhereKeepsThePhotos', async () => {
    // Another phone ticked the place first, and the account has that visit.
    server.store('user-a', 'theirs', { landmarkId: HUT, visitedOn: '2018', description: 'From the other phone' });
    const mine = await byHand(HUT, '2019');
    const photo = await photos.addPhoto({ visitId: mine.id }, prepared(), null);

    await pushVisits(client(), 'user-a');

    // The local visit is gone, the account's is here, and the photo moved onto it, queued to go up.
    expect(record(mine.id)).toBeUndefined();
    expect(record('theirs')).toMatchObject({ landmarkId: HUT, visitedOn: '2018', pending: false });
    expect(get(visits.visitsOf(HUT)).map((v) => v.id)).toEqual(['theirs']);
    const moved = get(photos.photoRecords).find((p) => p.id === photo.id);
    expect(moved).toMatchObject({ visitId: 'theirs', pending: true, hasFull: true, hasThumb: true });
    expect(await photos.photoBlob(photo.id, 'full')).toBeDefined();
    expect(get(photos.photosOfVisit('theirs')).map((p) => p.id)).toEqual([photo.id]);
  });

  it('already ticked, but the other tick is gone again: the local one stays queued and goes up next time', async () => {
    server.store('user-a', 'theirs', { landmarkId: HUT });
    const mine = await byHand();
    // Between this phone's refusal and its pull, the other phone removes its tick.
    const real = server.f;
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await real(input, init);
      if (res.status === 409) server.store('user-a', 'theirs', { landmarkId: HUT, deleted: true });
      return res;
    }) as typeof fetch);
    configureSession({ storage: memoryStorage(), fetch: globalThis.fetch, baseUrl: BASE });
    await signIn('a@example.com', 'a-long-password');

    await pushVisits(client(), 'user-a');
    expect(record(mine.id)).toMatchObject({ pending: true });
    expect(record(mine.id)!.syncError).toBeUndefined();

    await pushVisits(client(), 'user-a');
    expect(record(mine.id)).toMatchObject({ pending: false, owner: 'user-a' });
  });

  it('a refused visit is kept, says why, and stops being sent', async () => {
    const v = await byHand();
    await visits.applyServerVisit(v.id, (c) => c && { ...c, description: 'x'.repeat(501) });
    await pushVisits(client(), 'user-a');
    expect(record(v.id)).toMatchObject({ pending: false, syncError: 'A description can be at most 500 characters.' });
    await pushVisits(client(), 'user-a');
    expect(server.puts).toHaveLength(1);
    // The next edit clears the error and queues it again.
    await visits.updateVisit(v.id, { description: 'Shorter' });
    expect(record(v.id)!.syncError).toBeUndefined();
    await pushVisits(client(), 'user-a');
    expect(record(v.id)).toMatchObject({ pending: false, description: 'Shorter' });
  });

  it('a server error leaves the visit queued and fails the push', async () => {
    const v = await byHand();
    server.net.fail = 500;
    await expect(pushVisits(client(), 'user-a')).rejects.toThrow('PUT 500');
    expect(record(v.id)).toMatchObject({ pending: true });
  });

  it('anotherAccountsVisitsAreNotPushed', async () => {
    await visits.applyServerVisit('theirs', () => ({
      id: 'theirs', landmarkId: HUT, hikeId: null, visitedOn: null, description: '', visibility: 'FRIENDS',
      updatedAt: '2026-12-21T09:00:00.000Z', deleted: false, owner: 'user-b', pending: true,
    }));
    await pushVisits(client(), 'user-a');
    expect(server.puts).toEqual([]);
    // Nor does a pull write over it.
    server.store('user-a', 'theirs', { landmarkId: PEAK });
    await pullVisits(client(), 'user-a');
    expect(record('theirs')).toMatchObject({ owner: 'user-b', landmarkId: HUT });
  });

  it('a pull leaves a newer local edit waiting to go up', async () => {
    const v = await byHand();
    await pushVisits(client(), 'user-a');
    await visits.updateVisit(v.id, { description: 'Newer, here' });
    await pullVisits(client(), 'user-a');
    expect(record(v.id)).toMatchObject({ description: 'Newer, here', pending: true });
  });

  it('with no signal the push throws Offline and the tick waits', async () => {
    const v = await byHand();
    server.net.down = true;
    await expect(pushVisits(client(), 'user-a')).rejects.toThrow();
    expect(record(v.id)).toMatchObject({ pending: true });
    expect(get(visits.beenIds)).toEqual(new Set([HUT]));
  });
});
