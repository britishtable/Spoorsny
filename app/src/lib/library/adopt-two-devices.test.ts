import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { components } from '$lib/api/schema';
import { trackOf } from './fixtures';

// Kept across resetModules, as in tracks/store.test.ts.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());

type ServerHike = components['schemas']['Hike'];
type HikeWrite = components['schemas']['HikeWrite'];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const user = { id: 'user-a', displayName: 'Anele', initials: 'A', role: 'USER' as const };
const signedIn = { accessToken: 'a', accessExpiresAt: '2099-01-01T00:00:00.000Z', refreshToken: 'r', user };

/** The account's hikes, kept as the server's HikeService.upsert keeps them. Nothing else is on it. */
function account() {
  const rows = new Map<string, ServerHike>();
  let revision = 0;
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const { pathname, searchParams } = new URL(req.url);
    const since = Number(searchParams.get('since') ?? 0);
    const put = pathname.match(/^\/api\/v1\/hikes\/(.+)$/);
    if (put && req.method === 'PUT') {
      const w = (await req.json()) as HikeWrite;
      const stored = rows.get(put[1]);
      // Never later than now. A tombstone is final, a deletion always counts, and the later write wins, a tie going to the new one.
      const at = Math.min(Date.parse(w.updatedAt), Date.now());
      if (stored && (stored.deleted || (!w.deleted && Date.parse(stored.updatedAt) > at))) return json(stored);
      const kept = { ...w, id: put[1], updatedAt: new Date(at).toISOString(), revision: ++revision } as ServerHike;
      rows.set(put[1], kept);
      return json(kept);
    }
    if (pathname === '/api/v1/hikes') {
      const hikes = [...rows.values()].filter((h) => h.revision > since);
      return json({ hikes, next: Math.max(since, ...hikes.map((h) => h.revision)), hasMore: false });
    }
    const list = pathname.match(/^\/api\/v1\/(tracks|photos|visits)$/);
    return list ? json({ [list[1]]: [], next: since, hasMore: false }) : json({ detail: 'Not found' }, 404);
  }) as typeof globalThis.fetch;
  return { rows, fetch };
}

/** The app on one device, signed in. Each has its own modules, and works on its own database while it is the one in use. */
async function device(server: ReturnType<typeof account>) {
  const disk = new IDBFactory();
  globalThis.indexedDB = disk;
  vi.resetModules();
  const journal = await import('$lib/journal/store');
  const tracks = await import('$lib/tracks/store');
  const { configureSession, restoreSession } = await import('$lib/account/session');
  const { adoptRecordings } = await import('./adopt');
  const { adoptionOf } = await import('./rule');
  const { syncNow } = await import('$lib/sync/sync');
  configureSession({ storage: { load: () => signedIn, save: () => {}, clear: () => {} }, fetch: server.fetch, baseUrl: 'http://srv' });
  restoreSession();
  journal.viewer.set(user.id);
  await journal.hydrate();
  await tracks.loadTracks();
  // The line is on both, sent by the phone that recorded it.
  const line = trackOf({ id: 't1', name: 'Morning', owner: user.id, uploaded: true });
  await tracks.applyServerTrack('t1', () => line);
  return { ...journal, adoptRecordings, adoption: adoptionOf(line), syncNow, hike: () => get(journal.hikes).get('t1')! };
}

const LATER = 11 * 60_000;
/** B, which has the line and not the hike, waits and makes the hike itself. */
async function adopts(b: Awaited<ReturnType<typeof device>>) {
  await b.adoptRecordings(Date.now());
  expect(await b.adoptRecordings(Date.now() + LATER)).toEqual({ adopted: 1 });
}

beforeAll(async () => { await device(account()); }, 30_000);

describe('a hike made by one device for a recording another has already made a hike of', () => {
  const EDIT = { title: 'Up at dawn', description: 'With Sam.', visibility: 'FRIENDS' } as const;

  it.each([['first', true], ['last', false]])('never takes the place of what the hiker wrote in it, sent %s', async (_order, bFirst) => {
    const server = account();
    const a = await device(server);
    await a.adoptHike(a.adoption);
    a.setClockForTests(() => '2026-12-01T10:05:00.000Z');
    await a.updateHike('t1', EDIT);

    const b = await device(server);
    b.setClockForTests(() => '2026-12-01T12:00:00.000Z');
    await adopts(b);

    for (const phone of bFirst ? [b, a, b] : [a, b, a]) await phone.syncNow();
    expect(server.rows.get('t1')).toMatchObject(EDIT);
    expect(a.hike()).toMatchObject({ ...EDIT, pending: false });
    expect(b.hike()).toMatchObject({ ...EDIT, pending: false });
  });

  it('is the very same hike on both, timed by the end of the recording', async () => {
    const server = account();
    const made = [];
    for (const at of ['2026-12-01T10:05:00.000Z', '2026-12-03T12:00:00.000Z']) {
      const phone = await device(server);
      phone.setClockForTests(() => at);
      await adopts(phone);
      made.push(phone.hike());
    }
    expect(made[0].updatedAt).toBe('2026-12-01T10:00:00.000Z');
    expect(made[1]).toEqual(made[0]);
  });
});
