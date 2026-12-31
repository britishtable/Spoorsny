import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import {
  getAllHikes, getAllOwnRoutes, getAllPoints, getOldHikes, writeLibrary, putRouteNotes, getAllRouteNotes, replaceAllData,
  getMeta, setMeta, resetDbForTests, putOutboxItem, getOutboxFor, upgradeBlocked
} from './db';
import { get } from 'svelte/store';
import type { Hike } from '../data/types';
import type { OldHike } from '../library/move';
import { walkOf } from '../library/seed-fixtures';
import { trackOf } from '../library/fixtures';

const hike = (id: string, routeId: string | null = 'r1'): OldHike => ({
  id, routeId, title: '', description: '', hideEnds: false, trackId: null,
  date: '2026-07-21', notes: 'n', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
  startedAt: null, finishedAt: null, updatedAt: '2026-07-21T08:00:00.000Z',
  deleted: false, owner: null, pending: true
});

async function seedV2() {
  const raw = await openDB('kaapspoor', 2, {
    upgrade(d) { d.createObjectStore('journal', { keyPath: 'routeId' }); }
  });
  await raw.put('journal', { routeId: 'a', done: true, date: '2026-07-21', notes: 'nice', plan: { reversed: true } });
  await raw.put('journal', { routeId: 'b', done: false, date: null, notes: 'later' });
  await raw.put('journal', { routeId: 'c', done: true, date: null, notes: '' });
  raw.close();
}

async function seedV3() {
  const raw = await openDB('kaapspoor', 3, {
    upgrade(d) {
      d.createObjectStore('hikes', { keyPath: 'id' }).createIndex('byRoute', 'routeId');
      d.createObjectStore('routeNotes', { keyPath: 'routeId' });
      d.createObjectStore('meta');
    }
  });
  await raw.put('hikes', hike('h1'));
  await raw.put('routeNotes', { routeId: 'r1', notes: 'plan', updatedAt: 'x' });
  await raw.put('meta', 7, 'syncCursor:u');
  raw.close();
}

/** A hike as builds before version 5 stored it: no title, description, hideEnds or trackId. */
const oldHike = (id: string, visibility: 'PRIVATE' | 'FRIENDS' | 'PUBLIC') => ({
  id, routeId: 'r1', date: '2026-07-21', notes: 'n', visibility, notesVisibility: 'PRIVATE',
  startedAt: null, finishedAt: null, updatedAt: '2026-07-21T08:00:00.000Z',
  deleted: false, owner: 'u', pending: false
});

async function seedV5() {
  const raw = await openDB('kaapspoor', 5, {
    upgrade(d) {
      d.createObjectStore('hikes', { keyPath: 'id' }).createIndex('byRoute', 'routeId');
      d.createObjectStore('routeNotes', { keyPath: 'routeId' });
      d.createObjectStore('meta');
      d.createObjectStore('outbox', { keyPath: 'id' }).createIndex('byOwner', 'owner');
    }
  });
  await raw.put('hikes', { ...hike('h1'), trackId: 't1' });
  await raw.put('hikes', { ...hike('h2', null), deleted: true });
  await raw.put('meta', 7, 'syncCursor:u');
  raw.close();
}

async function seedV4() {
  const raw = await openDB('kaapspoor', 4, {
    upgrade(d) {
      d.createObjectStore('hikes', { keyPath: 'id' }).createIndex('byRoute', 'routeId');
      d.createObjectStore('routeNotes', { keyPath: 'routeId' });
      d.createObjectStore('meta');
      d.createObjectStore('outbox', { keyPath: 'id' }).createIndex('byOwner', 'owner');
    }
  });
  await raw.put('hikes', oldHike('p', 'PRIVATE'));
  await raw.put('hikes', oldHike('f', 'FRIENDS'));
  await raw.put('hikes', oldHike('e', 'PUBLIC'));
  raw.close();
}

const STORES = ['hikes', 'meta', 'outbox', 'ownRoutes', 'points', 'routeNotes', 'walks'];

beforeEach(async () => {
  await resetDbForTests();
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('kaapspoor');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
});

describe('hikes db', () => {
  it('upgrades a v2 journal', async () => {
    await seedV2();
    await resetDbForTests();
    const hikes = await getOldHikes();
    const notes = await getAllRouteNotes();
    expect(hikes.map((h) => h.routeId).sort()).toEqual(['a', 'c']);
    expect(hikes.find((h) => h.routeId === 'a')).toMatchObject({
      date: '2026-07-21', plan: { reversed: true }, pending: true
    });
    expect(notes.map((n) => n.routeId).sort()).toEqual(['a', 'b']);
    await resetDbForTests();
    const raw = await openDB('kaapspoor');
    expect(raw.version).toBe(6);
    expect([...raw.objectStoreNames]).not.toContain('journal');
    raw.close();
  });

  it('a failing upgrade leaves v2 intact', async () => {
    await seedV2();
    await resetDbForTests({ convert: () => { throw new Error('boom'); } });
    await expect(getOldHikes()).rejects.toBeDefined();
    await resetDbForTests();
    const raw = await openDB('kaapspoor');
    expect(raw.version).toBe(2);
    expect(await raw.getAll('journal')).toHaveLength(3);
    raw.close();
  });

  it('retries after a failed open', async () => {
    await seedV2();
    await resetDbForTests({ convert: () => { throw new Error('boom'); } });
    await expect(getOldHikes()).rejects.toBeDefined();
    await resetDbForTests();
    expect(await getOldHikes()).toHaveLength(2);
  });

  const line = trackOf({ id: 'h1' });
  const walk: Hike = walkOf({ id: 'h1' }, line);
  const points = { id: 'h1', segments: line.segments, marks: [] };

  it('round-trips a hike, its points, and route notes, and leaves the hikes from before the move alone', async () => {
    await writeLibrary({ hikes: [walk], points: [points] });
    await putRouteNotes({ routeId: 'r1', notes: 'plan', updatedAt: 'x' });
    expect(await getAllHikes()).toEqual([walk]);
    expect(await getAllPoints()).toEqual([points]);
    expect(await getOldHikes()).toEqual([]);
    expect(await getAllRouteNotes()).toEqual([{ routeId: 'r1', notes: 'plan', updatedAt: 'x' }]);
  });

  it('writes a hike, its route and its points together or not at all', async () => {
    const circular = { id: 'bad', segments: [], marks: [], f: () => 1 } as never;
    await expect(writeLibrary({ hikes: [walk], points: [points, circular] })).rejects.toBeDefined();
    expect(await getAllHikes()).toEqual([]);
    expect(await getAllPoints()).toEqual([]);
    expect(await getAllOwnRoutes()).toEqual([]);
  });

  it('replaceAllData replaces the hikes and the notes', async () => {
    await writeLibrary({ hikes: [walk], points: [points] });
    await putRouteNotes({ routeId: 'old', notes: '', updatedAt: 'x' });
    await replaceAllData({ hikes: [walkOf({ id: 'new' })], routeNotes: [{ routeId: 'new', notes: 'q', updatedAt: 'y' }], pointsGone: ['h1'] });
    expect((await getAllHikes()).map((h) => h.id)).toEqual(['new']);
    expect(await getAllPoints()).toEqual([]);
    expect((await getAllRouteNotes()).map((n) => n.routeId)).toEqual(['new']);
  });

  it('meta get/set', async () => {
    expect(await getMeta('k')).toBeUndefined();
    await setMeta('k', { a: 1 });
    expect(await getMeta('k')).toEqual({ a: 1 });
  });

  it('upgrading 3 → 4 adds outbox and keeps hikes and routeNotes', async () => {
    await seedV3();
    await resetDbForTests();
    expect(await getOldHikes()).toEqual([hike('h1')]);
    expect(await getAllRouteNotes()).toEqual([{ routeId: 'r1', notes: 'plan', updatedAt: 'x' }]);
    expect(await getMeta('syncCursor:u')).toBe(7);
    await putOutboxItem({ id: 'o1', owner: 'u', createdAt: 't', kind: 'confirmation', reportId: 'x', answer: 'GONE' });
    expect((await getOutboxFor('u')).map((i) => i.id)).toEqual(['o1']);
    await resetDbForTests();
    const raw = await openDB('kaapspoor');
    expect(raw.version).toBe(6);
    expect([...raw.objectStoreNames].sort()).toEqual(STORES);
    expect([...raw.transaction('outbox').store.indexNames]).toEqual(['byOwner']);
    raw.close();
  });

  it("db upgrade keeps old hikes' visibility and route and adds title '', description '', hideEnds true, trackId null", async () => {
    await seedV4();
    await resetDbForTests();
    const byId = new Map((await getOldHikes()).map((h) => [h.id, h]));
    for (const [id, visibility] of [['p', 'PRIVATE'], ['f', 'FRIENDS'], ['e', 'PUBLIC']] as const) {
      expect(byId.get(id)).toEqual({
        ...oldHike(id, visibility), title: '', description: '', hideEnds: true, trackId: null
      });
    }
  });

  it('an upgrade from version 5 keeps every hike and adds the empty stores', async () => {
    await seedV5();
    await resetDbForTests();
    expect(await getOldHikes()).toEqual([{ ...hike('h1'), trackId: 't1' }, { ...hike('h2', null), deleted: true }]);
    expect(await getMeta('syncCursor:u')).toBe(7);
    await resetDbForTests();
    const raw = await openDB('kaapspoor');
    expect(raw.version).toBe(6);
    expect([...raw.objectStoreNames].sort()).toEqual(STORES);
    for (const name of ['walks', 'ownRoutes', 'points']) {
      expect(await raw.count(name)).toBe(0);
      expect(raw.transaction(name).store.keyPath).toBe('id');
    }
    const { indexNames } = raw.transaction('walks').store;
    expect([...indexNames]).toEqual(['byRoute']);
    expect(raw.transaction('walks').store.index('byRoute').keyPath).toBe('routeId');
    raw.close();
  });

  it('a hike with no route is stored and read back', async () => {
    await writeLibrary({ hikes: [walkOf({ id: 'h1', routeId: null, title: 'Kloof walk' })] });
    expect(await getAllHikes()).toEqual([walkOf({ id: 'h1', routeId: null, title: 'Kloof walk' })]);
  });

  it('a fresh install creates every store', async () => {
    expect(await getOldHikes()).toEqual([]);
    await resetDbForTests();
    const raw = await openDB('kaapspoor');
    expect(raw.version).toBe(6);
    expect([...raw.objectStoreNames].sort()).toEqual(STORES);
    expect([...raw.transaction('hikes').store.indexNames]).toEqual(['byRoute']);
    raw.close();
  });

  it("getOutboxFor returns only that owner's items", async () => {
    await putOutboxItem({ id: 'a1', owner: 'a', createdAt: 't', kind: 'confirmation', reportId: 'x', answer: 'GONE' });
    await putOutboxItem({ id: 'b1', owner: 'b', createdAt: 't', kind: 'confirmation', reportId: 'x', answer: 'GONE' });
    expect((await getOutboxFor('a')).map((i) => i.id)).toEqual(['a1']);
  });

  // A tab still on the v3 build has no versionchange handler, so it never lets go: the upgrade
  // waits until it is closed. Meanwhile the app says so instead of waiting silently.
  it('a v3 tab holding the database open blocks the upgrade, and that is published until it closes', async () => {
    await seedV3();
    const old = await openDB('kaapspoor', 3); // no blocking handler: the v3 build's behaviour
    let reading: ReturnType<typeof getOldHikes> | null = null;
    try {
      expect(get(upgradeBlocked)).toBe(false);
      reading = getOldHikes();
      await vi.waitFor(() => expect(get(upgradeBlocked)).toBe(true));
    } finally {
      old.close();
    }
    expect(await reading).toEqual([hike('h1')]);
    expect(get(upgradeBlocked)).toBe(false);
  });

  // This tab holds a v6 connection; v7 opening in another tab fires versionchange here, and the
  // blocking handler closes it so that open is not left hanging. (A tab still running the v3
  // build has no such handler; this fix helps from v4 on.)
  it('an open v6 connection is closed when another tab opens v7, so that upgrade completes', async () => {
    await getOldHikes(); // this tab's connection is open
    let blocked = false;
    const newer = openDB('kaapspoor', 7, { blocked() { blocked = true; } });
    const raw = await Promise.race([
      newer,
      new Promise<null>((r) => setTimeout(() => r(null), 1000))
    ]);
    expect(raw).not.toBeNull();
    expect(raw!.version).toBe(7);
    expect(blocked).toBe(false);
    raw!.close();
    // This tab's build is now too old: its next call fails cleanly instead of hanging.
    const later = await Promise.race([
      getOldHikes().then(() => 'resolved', (e: Error) => e.name),
      new Promise<string>((r) => setTimeout(() => r('hung'), 1000))
    ]);
    expect(later).toBe('VersionError');
  });
});
