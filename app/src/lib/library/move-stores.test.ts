import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import { get } from 'svelte/store';
import type { Hike, OwnRoute } from '$lib/data/types';
import { reportError } from '$lib/errors/report';
import { getAllHikes, getMeta, getOldHikes, resetDbForTests, writeLibrary } from '$lib/journal/db';
import { addPhoto, deletePhoto, resetPhotosForTests } from '$lib/photos/store';
import { resetTracksForTests, type SavedTrack } from '$lib/tracks/store';
import { CASES, hikeOf, trackOf } from './fixtures';
import { moveOf, type Moved, type OldHike, type Points } from './move';
import { MOVED_KEY, moveState, moveStores, NotMovedError, resetMoveForTests } from './move-stores';

vi.mock('$lib/errors/report', () => ({ reportError: vi.fn() }));
// The rule itself, unless a test has it go wrong.
vi.mock('./move', async (original) => {
  const real = await original<typeof import('./move')>();
  return { ...real, moveOf: vi.fn(real.moveOf) };
});
const rule = (await vi.importActual<typeof import('./move')>('./move')).moveOf;

const reported = vi.mocked(reportError);
const NEW = ['walks', 'ownRoutes', 'points'] as const;

beforeEach(async () => {
  await Promise.all([resetDbForTests(), resetTracksForTests(), resetPhotosForTests()]);
  resetMoveForTests();
  globalThis.indexedDB = new IDBFactory();
  reported.mockReset();
  vi.mocked(moveOf).mockReset().mockImplementation(rule);
});
afterEach(() => vi.restoreAllMocks());

/** A hike as a build before the move wrote it. */
async function putHike(h: OldHike): Promise<void> {
  await getOldHikes();
  const raw = await openDB('kaapspoor');
  await raw.put('hikes', h);
  raw.close();
}

async function seed(hikes: OldHike[], tracks: SavedTrack[]): Promise<void> {
  for (const h of hikes) await putHike(h);
  const raw = await openDB('spoorsny-tracks', 2, { upgrade(d) { d.createObjectStore('tracks', { keyPath: 'id' }); } });
  for (const t of tracks) await raw.put('tracks', t);
  raw.close();
}

/** Everything in a store of a database, as it is on the device. */
async function all<T>(name: string, store: string): Promise<T[]> {
  const raw = await openDB(name);
  try { return await raw.getAll(store); } finally { raw.close(); }
}
const moved = async (): Promise<Moved> => ({
  hikes: await all<Hike>('kaapspoor', 'walks'),
  routes: await all<OwnRoute>('kaapspoor', 'ownRoutes'),
  points: await all<Points>('kaapspoor', 'points')
});
const sorted = (m: Moved): Moved => {
  const byId = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
  return { hikes: byId(m.hikes), routes: byId(m.routes), points: byId(m.points) };
};
const EMPTY: Moved = { hikes: [], routes: [], points: [] };

/** A hike with its recording, one by hand, a recording with none, one still to download, a file, and one deleted of each. */
const HIKES = [
  hikeOf({ id: 'h1', trackId: 't1' }), hikeOf({ id: 'h2' }), hikeOf({ id: 'gone', trackId: 'gone-line', deleted: true })
];
const TRACKS = [
  trackOf({ id: 't1', visible: true }), trackOf({ id: 'free' }),
  trackOf({ id: 'away', segments: [], needsFile: true, uploaded: true, owner: 'me' }),
  trackOf({ id: 'file', source: 'imported' }), trackOf({ id: 'dead', deleted: true, segments: [], pending: true })
];

describe('the move', () => {
  it('the move writes every walk, route and set of points, and then says done', async () => {
    await seed(HIKES, TRACKS);
    expect(get(moveState)).toBe('unknown');
    expect(await moveStores()).toBe('done');
    expect(get(moveState)).toBe('done');
    const written = await moved();
    expect(written).toEqual(sorted(rule(HIKES, TRACKS)));
    expect(written.hikes.map((h) => h.id)).toEqual(['away', 'dead', 'free', 'gone', 'h1', 'h2']);
    expect(written.routes.map((r) => r.id)).toEqual(['dead', 'file']);
    expect(written.points.map((p) => p.id)).toEqual(['file', 'free', 't1']);
    expect(await getMeta(MOVED_KEY)).toEqual({ version: 1, at: expect.any(String) });
    expect(reported).not.toHaveBeenCalled();
  });

  it.each(CASES)('passes its own check: $name', async ({ hikes, tracks }) => {
    await seed(hikes, tracks);
    expect(await moveStores()).toBe('done');
    expect(await moved()).toEqual(sorted(rule(hikes, tracks)));
  });

  it('nothing to move is done', async () => {
    expect(await moveStores()).toBe('done');
    expect(await moved()).toEqual(EMPTY);
    expect(await getMeta(MOVED_KEY)).toMatchObject({ version: 1 });
  });

  it('a second call does nothing', async () => {
    await seed(HIKES, TRACKS);
    await moveStores();
    const [before, at] = [await moved(), await getMeta(MOVED_KEY)];
    await putHike(hikeOf({ id: 'later' }));
    expect(await moveStores()).toBe('done');
    // Nor after the app was started again.
    resetMoveForTests();
    expect(await moveStores()).toBe('done');
    expect(get(moveState)).toBe('done');
    expect(moveOf).toHaveBeenCalledOnce();
    expect(await moved()).toEqual(before);
    expect(await getMeta(MOVED_KEY)).toEqual(at);
  });

  it('two calls at once are one move', async () => {
    await seed(HIKES, TRACKS);
    expect(await Promise.all([moveStores(), moveStores()])).toEqual(['done', 'done']);
    expect(moveOf).toHaveBeenCalledOnce();
  });

  it('the old stores are as they were', async () => {
    await seed(HIKES, TRACKS);
    const old = async () => [await all('kaapspoor', 'hikes'), await all('spoorsny-tracks', 'tracks')];
    const before = await old();
    expect(await moveStores()).toBe('done');
    expect(await old()).toEqual(before);
  });

  it('a move cut short starts clean', async () => {
    await seed(HIKES, TRACKS);
    await getOldHikes();
    const raw = await openDB('kaapspoor');
    await raw.put('walks', { ...rule(HIKES, TRACKS).hikes[0], title: 'Half' });
    await raw.put('walks', { ...rule(HIKES, TRACKS).hikes[0], id: 'stray' });
    await raw.put('ownRoutes', { ...rule(HIKES, TRACKS).routes[0], id: 'stray' });
    await raw.put('points', { id: 'stray', segments: [], marks: [] });
    raw.close();
    expect(await moveStores()).toBe('done');
    expect(await moved()).toEqual(sorted(rule(HIKES, TRACKS)));
  });

  it('tombstones known to this phone are given to the rule', async () => {
    // Its own hike was deleted: the recording is a route to follow, and no hike again.
    await seed([hikeOf({ id: 't', trackId: 't', deleted: true })], [trackOf({ id: 't' })]);
    expect(await moveStores()).toBe('done');
    const { hikes, routes } = await moved();
    expect(hikes).toMatchObject([{ id: 't', deleted: true, line: null }]);
    expect(routes).toMatchObject([{ id: 't', deleted: false, source: 'recorded' }]);
  });

  it('a hike made twice whose only content is a photo is kept', async () => {
    const twins = [hikeOf({ id: 't', trackId: 't' }), hikeOf({ id: 'u', trackId: 'u' }), hikeOf({ id: 'own', trackId: 't' }), hikeOf({ id: 'own2', trackId: 'u' })];
    await seed(twins, [trackOf({ id: 't' }), trackOf({ id: 'u' })]);
    const blob = new Blob(['x'], { type: 'image/jpeg' });
    const photo = { full: blob, thumb: blob, takenAt: null, width: 1, height: 1 } as Parameters<typeof addPhoto>[1];
    await addPhoto('t', photo, null);
    // A photo taken off again is nothing in it.
    await deletePhoto((await addPhoto('u', photo, null)).id);
    await resetPhotosForTests();
    expect(await moveStores()).toBe('done');
    const { hikes } = await moved();
    expect(hikes.map((h) => [h.id, h.deleted])).toEqual([['own', false], ['own2', false], ['t', false], ['u', true]]);
  });
});

describe('the check counts walks and points', () => {
  const drop = <T extends { id: string }>(items: T[], id: string) => items.filter((x) => x.id !== id);
  const wrong: [string, (m: Moved) => Moved][] = [
    ['a hike is missing', (m) => ({ ...m, hikes: drop(m.hikes, 'h2') })],
    ['a deleted hike is missing', (m) => ({ ...m, hikes: drop(m.hikes, 'gone') })],
    ['a hike made for a recording is missing', (m) => ({ ...m, hikes: drop(m.hikes, 'free') })],
    ['a hike is there twice', (m) => ({ ...m, hikes: [...m.hikes, m.hikes[0]] })],
    ['a hike nothing accounts for', (m) => ({ ...m, hikes: [...m.hikes, { ...m.hikes.find((x) => x.id === 'h2')!, id: 'stray' }] })],
    ['a live hike is deleted', (m) => ({ ...m, hikes: m.hikes.map((h) => (h.id === 'h2' ? { ...h, deleted: true } : h)) })],
    ['a deleted hike is live', (m) => ({ ...m, hikes: m.hikes.map((h) => (h.id === 'gone' ? { ...h, deleted: false } : h)) })],
    ['a hike has lost its line', (m) => ({ ...m, hikes: m.hikes.map((h) => (h.id === 'h1' ? { ...h, line: null } : h)) })],
    ['two hikes have one line', (m) => ({ ...m, hikes: m.hikes.map((h) => (h.id === 'h2' ? { ...h, line: m.hikes.find((x) => x.id === 'h1')!.line } : h)) })],
    ['two hikes have each other’s line', (m) => {
      const line = (id: string) => m.hikes.find((x) => x.id === id)!.line;
      return { ...m, hikes: m.hikes.map((h) => (h.id === 'h1' ? { ...h, line: line('free') } : h.id === 'free' ? { ...h, line: line('h1') } : h)) };
    }],
    ['a hike’s line has gone to one made for it', (m) => ({
      ...m, hikes: m.hikes.flatMap((h) => (h.id === 'h1' ? [{ ...h, line: null }, { ...h, id: 't1' }] : [h]))
    })],
    ['a route is missing', (m) => ({ ...m, routes: drop(m.routes, 'file') })],
    ['a deleted route is missing', (m) => ({ ...m, routes: drop(m.routes, 'dead') })],
    ['a line’s points are missing', (m) => ({ ...m, points: drop(m.points, 't1') })],
    ['a route’s points are missing', (m) => ({ ...m, points: drop(m.points, 'file') })],
    ['one point is missing', (m) => ({ ...m, points: m.points.map((p) => (p.id === 't1' ? { ...p, segments: [p.segments[0].slice(1)] } : p)) })],
    ['a line still to download does not say so', (m) => ({
      ...m, hikes: m.hikes.map((h) => (h.id === 'away' ? { ...h, line: { ...h.line!, needsFile: undefined } } : h))
    })]
  ];
  it.each(wrong)('%s', async (_, spoil) => {
    await seed(HIKES, TRACKS);
    vi.mocked(moveOf).mockImplementation((...given) => spoil(rule(...given)));
    expect(await moveStores()).toBe('failed');
    expect(get(moveState)).toBe('failed');
    expect(await getMeta(MOVED_KEY)).toBeUndefined();
    expect(await moved()).toEqual(EMPTY);
    expect(reported).toHaveBeenCalledOnce();
  });

  it('a line still to download has no points and passes', async () => {
    await seed([], [trackOf({ id: 'away', segments: [], needsFile: true, uploaded: true })]);
    expect(await moveStores()).toBe('done');
    const { hikes, points } = await moved();
    expect(hikes).toMatchObject([{ id: 'away', line: { fileId: 'away', needsFile: true } }]);
    expect(points).toEqual([]);
  });

  it('one that failed can be tried again, and is reported once', async () => {
    await seed(HIKES, TRACKS);
    vi.mocked(moveOf).mockImplementation(() => EMPTY);
    expect(await moveStores()).toBe('failed');
    expect(await moveStores()).toBe('failed');
    expect(reported).toHaveBeenCalledOnce();
    vi.mocked(moveOf).mockImplementation(rule);
    expect(await moveStores()).toBe('done');
    expect(get(moveState)).toBe('done');
    expect(await moved()).toEqual(sorted(rule(HIKES, TRACKS)));
  });

  it('a tab whose own try failed says done when another has made the move', async () => {
    await seed(HIKES, TRACKS);
    await getOldHikes();
    const raw = await openDB('kaapspoor');
    vi.mocked(moveOf).mockImplementationOnce((...given) => {
      // The other tab, in as soon as this one lets go.
      void (async () => {
        const tx = raw.transaction(['walks', 'meta'], 'readwrite');
        await tx.objectStore('walks').put(rule(...given).hikes[0]);
        await tx.objectStore('meta').put({ version: 1, at: 'theirs' }, MOVED_KEY);
        await tx.done;
        raw.close();
      })();
      throw new Error('No.');
    });
    expect(await moveStores()).toBe('done');
    expect(get(moveState)).toBe('done');
    expect(reported).not.toHaveBeenCalled();
    expect((await moved()).hikes).toHaveLength(1);
  });

  it('what is reported names no hike', async () => {
    await seed([hikeOf({ id: 'secret-id', title: 'Secret walk' })], []);
    vi.mocked(moveOf).mockImplementation(() => EMPTY);
    await moveStores();
    expect(String(reported.mock.calls[0][0])).not.toMatch(/secret/i);
  });
});

describe('a move that cannot be made fails, and does not throw', () => {
  it('when the phone refuses a write, leaving nothing half written', async () => {
    await seed(HIKES, TRACKS);
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'points') throw new DOMException('Full.', 'QuotaExceededError');
      return put.apply(this, args);
    });
    expect(await moveStores()).toBe('failed');
    expect(await moved()).toEqual(EMPTY);
    expect(await getMeta(MOVED_KEY)).toBeUndefined();
    expect(reported).toHaveBeenCalledOnce();
  });

  it.each(['kaapspoor', 'spoorsny-tracks', 'spoorsny-photos'])('when %s does not open, and is made once it does', async (name) => {
    const open = indexedDB.open.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation((n, v) => {
      if (n === name) throw new DOMException('No.', 'UnknownError');
      return open(n, v);
    });
    expect(await moveStores()).toBe('failed');
    expect(reported).toHaveBeenCalledOnce();
    spy.mockRestore();
    expect(await moveStores()).toBe('done');
  });
});
