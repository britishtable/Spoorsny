import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAllHikes, getAllOwnRoutes, getAllPoints, resetDbForTests } from '$lib/journal/db';
import { applyServerHike, deleteHike, hikes, onLocalWrite, setClockForTests, viewer } from '$lib/journal/store';
import type { ParsedTrack } from '$lib/tracks/gpx';
import { resetTracksForTests, savedTracks, trackRecords } from '$lib/tracks/store';
import {
  addRoutes, applyRoute, deleteRoute, loadRoutes, LockedLineError, onRouteWrite, ownRouteRecords, renameRoute, setRouteVisible, walkedRoute
} from './routes';
import { loadPoints, pointsHere, pointsOf } from './points';

const DAY = '2026-12-01';
const START = Date.parse('2026-12-01T06:00:00Z');
const END = Date.parse('2026-12-01T06:20:00Z');
const plan = (name: string, timed = false): ParsedTrack => ({
  name, marks: [{ lon: 19.3, lat: -33.4, name: 'Spring' }],
  segments: [[[19.3, -33.4, 500, timed ? START : null], [19.31, -33.41, 600, timed ? END : null]]]
});
const live = () => get(ownRouteRecords).filter((r) => !r.deleted);

afterEach(() => void vi.restoreAllMocks());
beforeEach(async () => {
  await resetDbForTests();
  globalThis.indexedDB = new IDBFactory();
  await resetTracksForTests();
  hikes.set(new Map());
  viewer.set(null);
  setClockForTests(null);
  await loadRoutes();
  await loadPoints();
});

/** The device refuses to write to this store. */
function full(name: string) {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === name) throw new DOMException('Full.', 'QuotaExceededError');
    return put.apply(this, args);
  });
}

describe('routes to follow', () => {
  it('keeps the routes of a file in the order it has them, newest file first, each with its points', async () => {
    const wrote = vi.fn();
    const off = onRouteWrite(wrote);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const [a, b] = await addRoutes([plan('Day 1'), plan('Day 2')]);
    clock.mockReturnValue(2_000);
    await addRoutes([plan('Later')]);
    clock.mockRestore();
    off();
    expect(wrote).toHaveBeenCalledTimes(2);
    expect(get(ownRouteRecords).map((r) => r.name)).toEqual(['Later', 'Day 1', 'Day 2']);
    expect([a.seq, b.seq]).toEqual([0, 1]);
    expect(a).toMatchObject({ source: 'imported', visible: true, pending: true, uploaded: false, deleted: false, owner: null });
    expect(await pointsOf(a.id)).toEqual({ id: a.id, segments: plan('').segments, marks: plan('').marks });
    // After a restart too.
    await resetTracksForTests();
    await loadRoutes();
    expect(get(ownRouteRecords).map((r) => r.name)).toEqual(['Later', 'Day 1', 'Day 2']);
  });

  it('are the viewer\u2019s, and one that is renamed on no account becomes theirs', async () => {
    const [r] = await addRoutes([plan('Plan')]);
    viewer.set('u1');
    await renameRoute(r.id, '  Our plan ');
    expect(live()[0]).toMatchObject({ name: 'Our plan', owner: 'u1', pending: true });
    viewer.set(null);
    await expect(renameRoute(r.id, 'No')).rejects.toBeInstanceOf(LockedLineError);
    await expect(deleteRoute(r.id)).rejects.toBeInstanceOf(LockedLineError);
    await expect(walkedRoute(r.id, DAY, 'PRIVATE')).rejects.toBeInstanceOf(LockedLineError);
  });

  it('showing one on the map says nothing to the account', async () => {
    const [r] = await addRoutes([plan('Plan')]);
    await applyRoute(r.id, (x) => ({ ...x!, pending: false }));
    const wrote = vi.fn();
    const off = onRouteWrite(wrote);
    await setRouteVisible(r.id, false);
    off();
    expect(live()[0]).toEqual({ ...r, visible: false, pending: false });
    expect(wrote).not.toHaveBeenCalled();
  });

  it('deleting takes the points; a tombstone stays only for an account to hear of', async () => {
    const [r] = await addRoutes([plan('Plan')]);
    await deleteRoute(r.id);
    expect(await getAllOwnRoutes()).toEqual([]);
    viewer.set('u1');
    const [mine] = await addRoutes([plan('Mine')]);
    await deleteRoute(mine.id);
    expect(await getAllOwnRoutes()).toEqual([expect.objectContaining({ id: mine.id, deleted: true, pending: true })]);
    expect(await getAllPoints()).toEqual([]);
    expect(get(pointsHere).size).toBe(0);
  });

  it('a file that cannot be written leaves none of its routes', async () => {
    const boom = full('points');
    await expect(addRoutes([plan('Plan')])).rejects.toThrow('Full.');
    boom.mockRestore();
    expect(get(ownRouteRecords)).toEqual([]);
    expect(await getAllOwnRoutes()).toEqual([]);
  });
});

describe('I walked this', () => {
  it('I walked this makes one hike and no route, in one go', async () => {
    viewer.set('u1');
    const [r] = await addRoutes([plan('Plan', true)]);
    // Halfway: the hike is written first, and the route then cannot be. Nothing of it stays.
    const boom = full('ownRoutes');
    await expect(walkedRoute(r.id, DAY, 'FRIENDS')).rejects.toThrow('Full.');
    boom.mockRestore();
    expect(get(hikes).size).toBe(0);
    expect(await getAllHikes()).toEqual([]);
    expect(live()).toEqual([r]);
    expect(await getAllOwnRoutes()).toEqual([r]);
    expect(await pointsOf(r.id)).not.toBeNull();

    const seen: string[][] = [];
    const off = trackRecords.subscribe((all) => seen.push(all.map((t) => t.id)));
    const h = await walkedRoute(r.id, DAY, 'FRIENDS');
    off();
    expect(h).toMatchObject({
      title: 'Plan', date: DAY, visibility: 'FRIENDS', shareConfirmed: true, visible: true, pending: true,
      startedAt: '2026-12-01T06:00:00.000Z', finishedAt: '2026-12-01T06:20:00.000Z',
      line: { fileId: r.id, source: 'imported', uploaded: false }, distanceM: r.distanceM, ascentM: r.ascentM, movingS: 1200
    });
    // A hike of its own, on the line's file.
    expect(h.id).not.toBe(r.id);
    expect(await getAllHikes()).toEqual([h]);
    expect(live()).toEqual([]);
    expect((await getAllOwnRoutes()).filter((x) => !x.deleted)).toEqual([]);
    expect((await getAllPoints()).map((p) => p.id)).toEqual([r.id]);
    // It never looked gone, nor was there twice: what is being followed goes on.
    expect(new Set(seen.map((ids) => ids.join()))).toEqual(new Set([r.id]));
    expect(get(savedTracks)[0].name).toBe('Plan');
  });

  it('takes a route the account has off the list without asking the account to delete it, or its file', async () => {
    viewer.set('u1');
    const [r] = await addRoutes([plan('Plan')]);
    await applyRoute(r.id, (x) => ({ ...x!, pending: false, uploaded: true }));
    const hike = vi.fn();
    const off = onLocalWrite(hike);
    const h = await walkedRoute(r.id, DAY, 'PRIVATE', { title: 'Mine', description: 'Wet', hideEnds: true, routeFirst: true });
    off();
    expect(hike).toHaveBeenCalledTimes(1);
    expect(h).toMatchObject({
      title: 'Mine', description: 'Wet', hideEnds: true, routeFirst: true, owner: 'u1', startedAt: null, finishedAt: null,
      line: { fileId: r.id, uploaded: true, untaken: true }
    });
    expect(await getAllOwnRoutes()).toEqual([expect.objectContaining({ id: r.id, deleted: true, pending: false })]);
  });

  it('a route that goes takes no points a hike has now, and a hike none that another has', async () => {
    const [r] = await addRoutes([plan('Plan')]);
    const h = await walkedRoute(r.id, DAY, 'PRIVATE');
    await applyRoute(r.id, () => null);
    expect(get(pointsHere).has(r.id)).toBe(true);
    await applyServerHike({ ...h, id: 'twin' });
    await deleteHike('twin');
    expect((await getAllPoints()).map((p) => p.id)).toEqual([r.id]);
    await deleteHike(h.id);
    expect(await getAllPoints()).toEqual([]);
  });

  it('leaves nothing of a route no account ever had', async () => {
    const [r] = await addRoutes([plan('Plan')]);
    await walkedRoute(r.id, DAY, 'PRIVATE');
    expect(await getAllOwnRoutes()).toEqual([]);
  });

  it('the times of a file of another day are not the hike\u2019s', async () => {
    const [r] = await addRoutes([plan('Plan', true)]);
    expect(await walkedRoute(r.id, '2026-12-20', 'PRIVATE')).toMatchObject({ date: '2026-12-20', startedAt: null, finishedAt: null });
  });
});
