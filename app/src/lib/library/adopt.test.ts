import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedTrack } from '$lib/tracks/store';
import { hikeOf, trackOf } from './fixtures';

// Kept across resetModules, as in tracks/store.test.ts.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());

const MIN = 60_000;
const SEEN = Date.parse('2026-12-05T08:00:00Z');

/** The app on one device: its stores, read from that device's own database. */
async function open(device: IDBFactory) {
  globalThis.indexedDB = device;
  vi.resetModules();
  const journal = await import('$lib/journal/store');
  const tracks = await import('$lib/tracks/store');
  const { markBeingSaved } = await import('$lib/tracks/being-saved');
  const { configureSession, restoreSession } = await import('$lib/account/session');
  const { adoptRecordings, adoptWhenSignedOut } = await import('./adopt');
  const db = await import('$lib/journal/db');
  /** Sees what is here, and comes back once the wait is over. */
  const adopt = async () => {
    await adoptRecordings(SEEN);
    return adoptRecordings(SEEN + 11 * MIN);
  };
  const seedTrack = async (partial: Partial<SavedTrack>) => { await tracks.applyServerTrack(partial.id!, () => trackOf(partial)); };
  return { ...journal, db, adopt, adoptRecordings, adoptWhenSignedOut, markBeingSaved, configureSession, restoreSession, seedTrack };
}
type App = Awaited<ReturnType<typeof open>>;

let app: App;
// The one-off transform of the modules is paid before the first test, not in its hook.
beforeAll(async () => { await open(new IDBFactory()); }, 30_000);
beforeEach(async () => {
  app = await open(new IDBFactory());
  await app.hydrate();
});

describe('adopting recordings', () => {
  it('makes one private hike for a recording that has none, under the track’s id', async () => {
    await app.seedTrack({ id: 't1', source: 'recorded', name: 'Morning' });
    expect(await app.adopt()).toEqual({ adopted: 1 });
    expect(get(app.hikes).size).toBe(1);
    expect(get(app.hikes).get('t1')).toMatchObject({
      id: 't1', trackId: 't1', title: 'Morning', visibility: 'PRIVATE', shareConfirmed: true, pending: true, deleted: false,
      date: '2026-12-01', startedAt: '2026-12-01T08:00:00.000Z', finishedAt: '2026-12-01T10:00:00.000Z', owner: null, routeId: null
    });
  });

  it('does nothing the second time, nor after a restart', async () => {
    const device = globalThis.indexedDB;
    await app.seedTrack({ id: 't1' });
    await app.adopt();
    const made = get(app.hikes).get('t1');
    expect(await app.adopt()).toEqual({ adopted: 0 });
    expect(get(app.hikes).size).toBe(1);
    expect(get(app.hikes).get('t1')).toBe(made);

    const again = await open(device as IDBFactory);
    await again.hydrate();
    expect(await again.adopt()).toEqual({ adopted: 0 });
    expect(get(again.hikes).get('t1')).toEqual(made);
  });

  it('leaves a split hike without a line, and keeps its recording as a hike only the hiker sees', async () => {
    const split = hikeOf({ id: 'h9', visibility: 'FRIENDS', startedAt: '2026-12-01T08:00:00.000Z', finishedAt: '2026-12-01T09:00:00.000Z' });
    await app.applyServerHike(split);
    await app.seedTrack({ id: 't9', name: 'And home' });
    expect(await app.adopt()).toEqual({ adopted: 1 });
    expect(get(app.hikes).get('h9')).toBe(split);
    expect(split.trackId).toBeNull();
    expect(get(app.hikes).get('t9')).toMatchObject({
      trackId: 't9', title: 'And home', visibility: 'PRIVATE', date: '2026-12-01',
      startedAt: '2026-12-01T08:00:00.000Z', finishedAt: '2026-12-01T10:00:00.000Z'
    });
  });

  it('does not bring back a hike deleted under the track’s id', async () => {
    const gone = hikeOf({ id: 't6', trackId: 't6', date: null, title: '', deleted: true });
    await app.applyServerHike(gone);
    await app.seedTrack({ id: 't6' });
    expect(await app.adopt()).toEqual({ adopted: 0 });
    // Nor when asked outright.
    const asked = { id: 't6', trackId: 't6', title: 'Back', date: '2026-12-01', startedAt: null, finishedAt: null, updatedAt: '2026-12-01T10:00:00.000Z' };
    expect(await app.adoptHike(asked)).toBe(gone);
    expect(get(app.hikes).get('t6')).toBe(gone);
  });

  it('leaves a hike there already as it is when asked to make it', async () => {
    const mine = hikeOf({ id: 't1', title: 'My own words', visibility: 'FRIENDS' });
    await app.applyServerHike(mine);
    const asked = { id: 't1', trackId: 't1', title: 'Track', date: '2026-12-01', startedAt: null, finishedAt: null, updatedAt: '2026-12-01T10:00:00.000Z' };
    expect(await app.adoptHike(asked)).toBe(mine);
    expect(get(app.hikes).get('t1')).toBe(mine);
  });

  it('two devices that adopt the same recording offline end as one hike', async () => {
    const [phoneA, phoneB] = [new IDBFactory(), new IDBFactory()];
    const made = [];
    for (const phone of [phoneA, phoneB]) {
      app = await open(phone);
      await app.hydrate();
      await app.seedTrack({ id: 't1', name: 'Morning' });
      expect(await app.adopt()).toEqual({ adopted: 1 });
      made.push(get(app.hikes).get('t1')!);
    }
    // A's hike comes to B, by way of the account, renamed there meanwhile.
    await app.applyServerHike({ ...made[0], title: 'Named on A', pending: false });
    expect([...get(app.hikes).values()].map((h) => [h.id, h.title])).toEqual([['t1', 'Named on A']]);
    expect(await app.adopt()).toEqual({ adopted: 0 });
    expect([...get(app.hikes).values()].map((h) => [h.id, h.title])).toEqual([['t1', 'Named on A']]);
  });

  it('is the signed-in hiker’s own, and leaves another account’s recordings alone', async () => {
    app.viewer.set('user-b');
    await app.seedTrack({ id: 'theirs', owner: 'user-a' });
    await app.seedTrack({ id: 'mine', owner: 'user-b' });
    await app.seedTrack({ id: 'nobodys', owner: null });
    expect(await app.adopt()).toEqual({ adopted: 2 });
    expect([...get(app.hikes).values()].map((h) => [h.id, h.owner]).sort()).toEqual([['mine', 'user-b'], ['nobodys', 'user-b']]);
  });

  it('signed out, leaves an account’s recordings for when it is signed in again', async () => {
    await app.seedTrack({ id: 'theirs', owner: 'user-a' });
    expect(await app.adopt()).toEqual({ adopted: 0 });
    expect(get(app.hikes).size).toBe(0);
  });

  it('stops when someone else signs in meanwhile', async () => {
    await app.seedTrack({ id: 't1' });
    await app.adoptRecordings(SEEN);
    const run = app.adoptRecordings(SEEN + 11 * MIN);
    app.viewer.set('user-b');
    expect(await run).toEqual({ adopted: 0 });
    expect(get(app.hikes).size).toBe(0);
  });

  it('leaves a recording that is being saved, and takes it once that is over', async () => {
    await app.seedTrack({ id: 't1' });
    await app.seedTrack({ id: 't2' });
    const saved = app.markBeingSaved('t1');
    expect(await app.adopt()).toEqual({ adopted: 1 });
    expect([...get(app.hikes).keys()]).toEqual(['t2']);
    saved();
    expect(await app.adopt()).toEqual({ adopted: 1 });
    expect(get(app.hikes).has('t1')).toBe(true);
  });

  describe('the wait, from when this device first saw a recording with no hike', () => {
    const since = () => app.db.getMeta<Record<string, number>>('unownedSince');

    it.each([
      ['saved long ago', Date.parse('2026-12-01T10:00:00Z')], ['of no known time', NaN], ['by a clock that is ahead', Date.parse('2030-01-01T00:00:00Z')]
    ])('is ten minutes, whenever it was saved: %s', async (_when, addedAt) => {
      await app.seedTrack({ id: 't1', addedAt });
      expect(await app.adoptRecordings(SEEN)).toEqual({ adopted: 0 });
      expect(await app.adoptRecordings(SEEN + 9 * MIN)).toEqual({ adopted: 0 });
      expect(await since()).toEqual({ t1: SEEN });
      expect(await app.adoptRecordings(SEEN + 11 * MIN)).toEqual({ adopted: 1 });
      await app.adoptRecordings(SEEN + 12 * MIN);
      expect(await since()).toEqual({});
    });

    it('holds for a recording split from its hike too', async () => {
      await app.applyServerHike(hikeOf({ id: 'h1', startedAt: '2026-12-01T08:00:00.000Z', finishedAt: '2026-12-01T09:00:00.000Z' }));
      await app.seedTrack({ id: 't1' });
      expect(await app.adoptRecordings(SEEN)).toEqual({ adopted: 0 });
      expect(await app.adoptRecordings(SEEN + 11 * MIN)).toEqual({ adopted: 1 });
    });

    it('goes on across a restart', async () => {
      const device = globalThis.indexedDB as IDBFactory;
      await app.seedTrack({ id: 't1' });
      await app.adoptRecordings(SEEN);
      const again = await open(device);
      await again.hydrate();
      expect(await again.adoptRecordings(SEEN + 11 * MIN)).toEqual({ adopted: 1 });
    });

    it('is over, and forgotten, when its hike arrives', async () => {
      await app.seedTrack({ id: 't1' });
      await app.adoptRecordings(SEEN);
      await app.applyServerHike(hikeOf({ id: 'h1', trackId: 't1' }));
      expect(await app.adoptRecordings(SEEN + 11 * MIN)).toEqual({ adopted: 0 });
      expect([...get(app.hikes).keys()]).toEqual(['h1']);
      expect(await since()).toEqual({});
    });

    it('is forgotten when the recording goes', async () => {
      await app.seedTrack({ id: 't1' });
      await app.adoptRecordings(SEEN);
      await app.seedTrack({ id: 't1', deleted: true, segments: [] });
      await app.adoptRecordings(SEEN + MIN);
      expect(await since()).toEqual({});
    });

    it('starts again when the clock has been put back', async () => {
      await app.seedTrack({ id: 't1' });
      await app.adoptRecordings(SEEN);
      await app.adoptRecordings(SEEN - 60 * MIN);
      expect(await since()).toEqual({ t1: SEEN - 60 * MIN });
    });
  });

  it('makes no hike for a recording that got one while the device was being read', async () => {
    await app.seedTrack({ id: 't1' });
    await app.seedTrack({ id: 't2' });
    await app.adoptRecordings(SEEN);
    const read = vi.spyOn(app.db, 'getAllHikes').mockImplementation(async () => {
      await app.applyServerHike(hikeOf({ id: 'h1', trackId: 't1' }));
      return [];
    });
    expect(await app.adoptRecordings(SEEN + 11 * MIN)).toEqual({ adopted: 1 });
    expect([...get(app.hikes).keys()].sort()).toEqual(['h1', 't2']);
    read.mockRestore();
  });

  it('reads the hikes on the device again only when there is one to make', async () => {
    const read = vi.spyOn(app.db, 'getAllHikes');
    await app.adoptRecordings(SEEN);
    await app.seedTrack({ id: 't1' });
    await app.adoptRecordings(SEEN);
    expect(read).not.toHaveBeenCalled();
    await app.adoptRecordings(SEEN + 11 * MIN);
    expect(read).toHaveBeenCalledTimes(1);
    read.mockRestore();
  });

  it('makes nothing while the hikes on the device have not been read, or could not be', async () => {
    const device = globalThis.indexedDB as IDBFactory;
    await app.seedTrack({ id: 't1' });
    await app.applyServerHike(hikeOf({ id: 'h1', trackId: 't1' }));
    const again = await open(device);
    expect(await again.adopt()).toEqual({ adopted: 0 });
    // As hydrate leaves it when the read fails.
    again.journalLoaded.set(true);
    expect(await again.adopt()).toEqual({ adopted: 0 });
    expect(get(again.hikes).size).toBe(0);
  });
});

describe('adopting at app start', () => {
  const user = { id: 'user-a', displayName: 'Anele', initials: 'A', role: 'USER' as const };
  const signedIn = { accessToken: 'a', accessExpiresAt: '2099-01-01T00:00:00.000Z', refreshToken: 'r', user };

  it('with no session, adopts once the hikes and the tracks have been read', async () => {
    const device = globalThis.indexedDB as IDBFactory;
    await app.seedTrack({ id: 't1' });
    const again = await open(device);
    await again.adoptWhenSignedOut();
    expect(get(again.hikes).size).toBe(0);
    await again.hydrate();
    await again.adoptWhenSignedOut();
    expect(get(again.hikes).get('t1')).toMatchObject({ visibility: 'PRIVATE', owner: null });
  });

  it('with no session, does not wait, but leaves a recording that is being saved', async () => {
    await app.seedTrack({ id: 't1', addedAt: Date.now() });
    await app.seedTrack({ id: 't2', addedAt: Date.now() });
    const saved = app.markBeingSaved('t1');
    await app.adoptWhenSignedOut();
    expect([...get(app.hikes).keys()]).toEqual(['t2']);
    saved();
    await app.adoptWhenSignedOut();
    expect([...get(app.hikes).keys()].sort()).toEqual(['t1', 't2']);
  });

  it('with a session, leaves it to the sync', async () => {
    app.configureSession({ storage: { load: () => signedIn, save: () => {}, clear: () => {} } });
    app.restoreSession();
    await app.seedTrack({ id: 't1' });
    await app.adoptRecordings(SEEN);
    await app.adoptWhenSignedOut();
    expect(get(app.hikes).size).toBe(0);
    // The sync's own run waits, then makes it.
    expect(await app.adoptRecordings(SEEN + 9 * MIN)).toEqual({ adopted: 0 });
    expect(await app.adoptRecordings(SEEN + 11 * MIN)).toEqual({ adopted: 1 });
  });
});
