import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as db from '$lib/journal/db';
import { hikes, journalLoaded, logHike, replaceAll, routeNotes } from '$lib/journal/store';
import { importOpened, openedTrack } from '$lib/tracks/opened';
import { resetTracksForTests } from '$lib/tracks/store';
import { hikeOf, trackOf } from './fixtures';
import * as move from './move';
import { moveState, NotMovedError, resetMoveForTests } from './move-stores';
import { startLibrary } from './start';

vi.mock('$lib/errors/report', () => ({ reportError: vi.fn() }));
vi.mock('./move', async (original) => {
  const real = await original<typeof import('./move')>();
  return { ...real, moveOf: vi.fn(real.moveOf) };
});
const rule = (await vi.importActual<typeof import('./move')>('./move')).moveOf;
const moveOf = vi.mocked(move.moveOf);

const GPX = '<gpx><trk><name>Plan</name><trkseg><trkpt lat="-33.9" lon="18.4"/><trkpt lat="-33.91" lon="18.4"/></trkseg></trk></gpx>';
const settle = () => new Promise((r) => setTimeout(r, 60));

beforeEach(async () => {
  moveOf.mockReset().mockImplementation(rule);
  await db.resetDbForTests();
  await resetTracksForTests();
  resetMoveForTests();
  globalThis.indexedDB = new IDBFactory();
  hikes.set(new Map());
  routeNotes.set(new Map());
  journalLoaded.set(false);
  openedTrack.set(null);
  // A hike and a note as a build before the move left them.
  await db.getOldHikes();
  const raw = await openDB('kaapspoor');
  await raw.put('hikes', hikeOf({ id: 'h1' }));
  await raw.put('routeNotes', { routeId: 'r1', notes: 'gate code', updatedAt: '2026-12-01T00:00:00.000Z' });
  raw.close();
});

describe('the app’s start', () => {
  it('moves the hikes, then reads them, and only then begins the sync, once the sign-in is known', async () => {
    let signedIn = () => {};
    const seen: unknown[] = [];
    moveOf.mockImplementation((...given) => { seen.push(['move', get(journalLoaded)]); return rule(...given); });
    const stop = startLibrary(new Promise<void>((ok) => { signedIn = ok; }), () => { seen.push(['begin', get(moveState), [...get(hikes).keys()]]); });
    await vi.waitFor(() => expect(get(journalLoaded)).toBe(true));
    await settle();
    expect(seen).toEqual([['move', false]]);
    signedIn();
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]).toEqual(['begin', 'done', ['h1']]);
    stop();
  });

  it('that cannot move them reads no hikes and begins nothing, and keeps the notes; tried again, it begins once', async () => {
    moveOf.mockImplementation(() => { throw new Error('no'); });
    const begin = vi.fn();
    const stop = startLibrary(Promise.resolve(), begin);
    await vi.waitFor(() => expect(get(moveState)).toBe('failed'));
    await settle();
    expect(begin).not.toHaveBeenCalled();
    expect([get(journalLoaded), get(hikes).size, get(routeNotes).get('r1')?.notes]).toEqual([false, 0, 'gate code']);

    const { moveStores } = await import('./move-stores');
    await moveStores();
    await settle();
    expect(begin).not.toHaveBeenCalled();
    moveOf.mockImplementation(rule);
    await moveStores();
    await vi.waitFor(() => expect(begin).toHaveBeenCalledTimes(1));
    expect([get(journalLoaded), [...get(hikes).keys()]]).toEqual([true, ['h1']]);
    await settle();
    expect(begin).toHaveBeenCalledTimes(1);
    stop();
  });

  it('left before it is done begins nothing', async () => {
    const begin = vi.fn();
    startLibrary(Promise.resolve(), begin)();
    await settle();
    expect(begin).not.toHaveBeenCalled();
  });
});

describe('before the move is made', () => {
  it('a file another app opens is imported only once it is', async () => {
    const importing = importOpened({ name: 'plan.gpx', text: GPX }, () => {});
    await importing;
    expect(moveOf).toHaveBeenCalledTimes(1);
    expect(get(moveState)).toBe('done');
    expect(await db.getAllOwnRoutes()).toMatchObject([{ name: 'Plan', deleted: false }]);
    expect((await db.getAllHikes()).map((h) => h.id)).toEqual(['h1']);
  });

  it('nothing is written where it failed: not a file opened, a hike, or an import', async () => {
    moveOf.mockImplementation(() => { throw new Error('no'); });
    await importOpened({ name: 'plan.gpx', text: GPX }, () => {});
    expect(get(openedTrack)).toEqual({ problem: "The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again." });
    await expect(logHike({ routeId: 'r1', date: null, notes: '' })).rejects.toBeInstanceOf(NotMovedError);
    await expect(replaceAll({ hikes: [], routeNotes: [] })).rejects.toBeInstanceOf(NotMovedError);
    const raw = await openDB('kaapspoor');
    expect([await raw.count('walks'), await raw.count('ownRoutes'), await raw.count('points'), await raw.count('hikes'), await raw.count('routeNotes')]).toEqual([0, 0, 0, 1, 1]);
    raw.close();
  });
});

describe('hikes on no account split from their recordings', () => {
  const at = (time: string) => `2026-12-01T${time}:00.000Z`;
  const ms = (time: string) => Date.parse(at(time));
  /** A phone as a build before the move left it: a hike from 08:00 to 09:00, and the recording of it to 10:00. */
  const before = async (visibility: 'PRIVATE' | 'FRIENDS') => {
    const raw = await openDB('kaapspoor');
    await raw.put('hikes', hikeOf({ id: 'mine', visibility, startedAt: at('08:00'), finishedAt: at('09:00') }));
    raw.close();
    const tracks = await openDB('spoorsny-tracks', 2, { upgrade(d) { d.createObjectStore('tracks', { keyPath: 'id' }); } });
    const segments = [['08:00', '08:30', '09:00', '09:30', '10:00'].map((t, i): [number, number, number, number] => [18.4, -34 + i / 100, 100, ms(t)])];
    await tracks.put('tracks', trackOf({ id: 'rec', segments }));
    tracks.close();
  };
  const started = async () => {
    const begin = vi.fn();
    const stop = startLibrary(Promise.resolve(), begin);
    await vi.waitFor(() => expect(begin).toHaveBeenCalled(), { timeout: 4000 });
    stop();
    return new Map((await db.getAllHikes()).map((h) => [h.id, h]));
  };

  it('are joined to them before the sync begins', async () => {
    await before('PRIVATE');
    const now = await started();
    expect(now.get('mine')).toMatchObject({ line: { fileId: 'rec', part: { from: null, to: ms('09:00') } }, finishedAt: at('09:00') });
    expect(now.get('rec')!.deleted).toBe(true);
    expect((await db.getPoints('rec'))!.segments[0]).toHaveLength(5);
  });

  it('are left where the hike is to be shared once there is an account', async () => {
    await before('FRIENDS');
    const now = await started();
    expect([now.get('mine')!.line, now.get('rec')!.line!.fileId]).toEqual([null, 'rec']);
  });
});
