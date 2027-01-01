import 'fake-indexeddb/auto';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { configureSession, signIn } from '../account/session';
import type { Hike } from '../data/types';
import { iso, min, point, twelve } from '../hike/fixtures/twelve';
import { trackOf } from '../library/fixtures';
import { clearLibrary, walkOf } from '../library/seed-fixtures';
import { BASE, fakeAccount, memoryStorage, type FakeAccount, type HikeWrite } from '../sync/fake-account';
import { syncNow } from '../sync/sync';
import { newLine } from '../tracks/measure';
import { loadTracks, type WholeLine } from '../tracks/store';
import { setMeta } from './db';
import { importFile, serialize } from './io';
import { hikes, journalLoaded, logHike } from './store';

/** What the account, and so the hiker's friends, get of a hike in a file whose marks leave nothing of its recording. */
let server: FakeAccount;
const NOTHING = { from: min(50), to: null, movedAt: 9 };
const line = trackOf({ id: 'h1', segments: twelve().segments });
/** The file says it is shared with everybody, and that it is from before or after what the account has. */
const file = (updatedAt: string): string => {
  const h = walkOf({ id: 'h1', title: 'In the file', visibility: 'PUBLIC', shareConfirmed: true, updatedAt }, line);
  return serialize({ hikes: [{ ...h, line: { ...h.line!, part: NOTHING } }], routeNotes: [], lines: [{ ...line, whole: true } as WholeLine] });
};
const shared: HikeWrite = {
  routeId: null, title: 'Shared', description: '', hideEnds: false, date: '2026-12-28', notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', shareConfirmed: true,
  startedAt: null, finishedAt: null, updatedAt: '2026-12-29T00:00:00.000Z', deleted: false, plan: null, review: null
};
const sentLines = () => server.hikePuts.map((p) => p.body.line ?? null);
const here = (): Hike => get(hikes).get('h1')!;

beforeEach(async () => {
  server = fakeAccount();
  globalThis.fetch = server.fetch;
  configureSession({ storage: memoryStorage(), fetch: server.fetch, baseUrl: BASE });
  await loadTracks();
  journalLoaded.set(true);
  await clearLibrary();
  await signIn('a@example.com', 'a-long-password');
  await setMeta('syncCursor:user-a', 0);
});

describe.each([['before', '2026-12-28T12:00:00.000Z'], ['after', '2026-12-30T00:00:00.000Z']])('a file from %s the account’s copy, whose marks leave nothing', (_, updatedAt) => {
  it.each(['merge', 'replace'] as const)('a hike not here, which the account has shared with no line, gets none there: %s', async (mode) => {
    server.putHike('user-a', 'h1', shared);
    await importFile(file(updatedAt), mode);
    await syncNow();
    await syncNow();
    expect(sentLines().filter(Boolean)).toEqual([]);
    expect(server.hike('h1')!.line).toBeNull();
    expect(server.log.filter((l) => l.startsWith('r2put') || l.startsWith('upload'))).toEqual([]);
  });

  it.each(['merge', 'replace'] as const)('one here shared with no line gets none there: %s', async (mode) => {
    server.putHike('user-a', 'h1', shared);
    await syncNow();
    expect(here()).toMatchObject({ title: 'Shared', line: null });
    await importFile(file(updatedAt), mode);
    await syncNow();
    await syncNow();
    expect(sentLines().filter(Boolean)).toEqual([]);
    expect(server.hike('h1')!.line).toBeNull();
  });

  it.each(['merge', 'replace'] as const)('one here with a line sends nothing of the file’s: %s', async (mode) => {
    const own = { ...twelve(), segments: [twelve().segments[0].slice(0, 5)] };
    await logHike({ id: 'h1', routeId: null, title: 'Here', date: '2026-12-28', notes: '', startedAt: iso(min(0)), finishedAt: iso(min(4)) }, newLine('h1', own, 'recorded'));
    await syncNow();
    const was = server.hike('h1')!.line;
    expect(was).not.toBeNull();
    server.hikePuts.length = 0;
    await importFile(file(updatedAt), mode);
    await syncNow();
    expect(server.hike('h1')!.line).toEqual(was);
    for (const l of sentLines()) if (l) expect(Math.max(...l.line!.flat().map((p) => p[1]))).toBeLessThanOrEqual(point(4)[1] + 1e-6);
  });
});
