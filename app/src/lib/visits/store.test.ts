import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hike } from '$lib/data/types';
import type { PreparedPhoto } from '$lib/photos/prepare';
import type { Visit } from './store';

let mod: typeof import('./store');
let journal: typeof import('$lib/journal/store');
let photos: typeof import('$lib/photos/store');

const HUT = 'cape-town/kings-blockhouse';
const PEAK = 'cape-town/devils-peak';

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  journal = await import('$lib/journal/store');
  photos = await import('$lib/photos/store');
  mod = await import('./store');
  journal.viewer.set('me');
  journal.hikes.set(new Map([['h1', hike('h1')]]));
});

function hike(id: string, patch: Partial<Hike> = {}): Hike {
  return {
    id, routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-12-21',
    notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
    updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: 'me', pending: false, ...patch,
  };
}

/** A visit as a pull leaves it: the server's, settled. */
function pulled(id: string, patch: Partial<Visit> = {}): Visit {
  return {
    id, landmarkId: HUT, hikeId: null, visitedOn: null, description: '', visibility: 'FRIENDS',
    updatedAt: '2026-12-21T09:00:00.000Z', deleted: false, owner: 'me', pending: false, ...patch,
  };
}
const fromHike = (id: string, hikeId: string, patch: Partial<Visit> = {}) => pulled(id, { hikeId, visibility: null, ...patch });
const put = (v: Visit) => mod.applyServerVisit(v.id, () => v);

const bytes = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' });
const prepared = (): PreparedPhoto => ({ full: bytes(1, 2, 3, 4), thumb: bytes(9, 8), width: 1600, height: 1200, takenAt: null, place: null });
const tick = (landmarkId = HUT, visitedOn: string | null = '2019') =>
  mod.tickByHand(landmarkId, { visitedOn, description: 'Windy', visibility: 'FRIENDS' });

describe('visits on the device', () => {
  it('tickSurvivesReload', async () => {
    const v = await tick();
    expect(v).toMatchObject({
      landmarkId: HUT, hikeId: null, visitedOn: '2019', description: 'Windy', visibility: 'FRIENDS',
      deleted: false, owner: 'me', pending: true,
    });
    await mod.resetVisitsForTests();
    expect(get(mod.visitRecords)).toEqual([]);
    await mod.loadVisits();
    expect(get(mod.visitRecords)).toEqual([v]);
    expect(get(mod.beenIds)).toEqual(new Set([HUT]));
  });

  it('a tick made signed out is on no account', async () => {
    journal.viewer.set(null);
    expect((await tick()).owner).toBeNull();
  });

  it('secondTickOfTheSameLandmarkReturnsTheFirst', async () => {
    const first = await tick();
    const second = await mod.tickByHand(HUT, { visitedOn: '2021', description: 'Again', visibility: 'PUBLIC' });
    expect(second).toEqual(first);
    expect(get(mod.visitRecords)).toHaveLength(1);
    // Another place is another visit, and a hike's visit of the same place doesn't stand in for a by-hand one.
    await tick(PEAK);
    await put(fromHike('hv', 'h1', { landmarkId: 'cape-town/woodstock-cave' }));
    const own = await tick('cape-town/woodstock-cave');
    expect(own.hikeId).toBeNull();
    expect(get(mod.visitRecords)).toHaveLength(4);
  });

  it('beenIdsCountsHikeAndHandVisitsOnce', async () => {
    await tick();
    await put(fromHike('hv1', 'h1'));
    await put(fromHike('hv2', 'h1', { landmarkId: PEAK }));
    expect(get(mod.beenIds)).toEqual(new Set([HUT, PEAK]));
    expect(get(mod.visitsOf(HUT))).toHaveLength(2);
    expect(get(mod.visitsOf(PEAK)).map((v) => v.id)).toEqual(['hv2']);
  });

  it('aHikeVisitWhoseHikeIsGoneIsNotVisible', async () => {
    await put(fromHike('hv1', 'h1'));
    await put(fromHike('hv2', 'not-on-this-phone', { landmarkId: PEAK }));
    expect(get(mod.visibleVisits).map((v) => v.id)).toEqual(['hv1']);
    // Deleting the hike here takes its tick off the card at once.
    journal.hikes.set(new Map([['h1', hike('h1', { deleted: true })]]));
    expect(get(mod.visibleVisits)).toEqual([]);
    expect(get(mod.beenIds).size).toBe(0);
  });

  it('untickNeverSyncedIsGoneAtOnce', async () => {
    journal.viewer.set(null);
    const v = await tick();
    const wrote = vi.fn();
    mod.onVisitWrite(wrote);
    await mod.untick(v.id);
    expect(get(mod.visitRecords)).toEqual([]);
    await mod.resetVisitsForTests();
    await mod.loadVisits();
    expect(get(mod.visitRecords)).toEqual([]);
    expect(wrote).toHaveBeenCalledTimes(1);
  });

  it('untickSyncedLeavesAPendingTombstone', async () => {
    await put(pulled('v1', { visitedOn: '2019-07', description: 'Cold' }));
    await mod.untick('v1');
    expect(get(mod.visitRecords)).toEqual([
      expect.objectContaining({ id: 'v1', deleted: true, pending: true, description: '', visitedOn: null, owner: 'me' }),
    ]);
    expect(get(mod.visibleVisits)).toEqual([]);
    // A hike's visit too: the account must hear of the untick, to remember it.
    await put(fromHike('hv1', 'h1'));
    await mod.untick('hv1');
    expect(get(mod.visitRecords).find((v) => v.id === 'hv1')).toMatchObject({ deleted: true, pending: true, hikeId: 'h1' });
    // Ticking the place again by hand makes a new visit.
    const again = await tick();
    expect(again.id).not.toBe('v1');
  });

  it('untickRemovesItsPhotos', async () => {
    const v = await tick();
    const other = await tick(PEAK);
    const mine = await photos.addPhoto({ visitId: v.id }, prepared(), null);
    const kept = await photos.addPhoto({ visitId: other.id }, prepared(), null);
    const onHike = await photos.addPhoto('h1', prepared(), null);
    expect(get(photos.photosOfVisit(v.id)).map((p) => p.id)).toEqual([mine.id]);

    await mod.untick(v.id);

    expect(get(photos.photoRecords).map((p) => p.id).sort()).toEqual([kept.id, onHike.id].sort());
    expect(await photos.photoBlob(mine.id, 'full')).toBeUndefined();
    expect(await photos.photoBlob(kept.id, 'full')).toBeDefined();
  });

  it('aHikeVisitCannotBeEdited', async () => {
    await put(fromHike('hv1', 'h1'));
    await expect(mod.updateVisit('hv1', { description: 'Mine now' })).rejects.toThrow(/ticked by your hike/);
    expect(get(mod.visitRecords)[0]).toMatchObject({ description: '', pending: false });
  });

  it('an edit is stamped, cut to 500 and queued', async () => {
    await put(pulled('v1'));
    const wrote = vi.fn();
    mod.onVisitWrite(wrote);
    await mod.updateVisit('v1', { description: 'x'.repeat(600), visitedOn: '2019-07-14', visibility: 'PRIVATE' });
    const v = get(mod.visitRecords)[0];
    expect(v.description).toHaveLength(mod.VISIT_DESCRIPTION_MAX);
    expect(v).toMatchObject({ visitedOn: '2019-07-14', visibility: 'PRIVATE', pending: true });
    expect(v.updatedAt > '2026-12-21T09:00:00.000Z').toBe(true);
    expect(wrote).toHaveBeenCalledTimes(1);
    await expect(mod.updateVisit('v1', { visitedOn: '2019-02-30' })).rejects.toThrow(/A date is/);
  });

  it('anotherAccountsVisitsAreHidden', async () => {
    await put(pulled('theirs', { owner: 'someone-else' }));
    await put(pulled('unowned', { owner: null, landmarkId: PEAK }));
    expect(get(mod.visibleVisits).map((v) => v.id)).toEqual(['unowned']);
    expect(get(mod.beenIds)).toEqual(new Set([PEAK]));
    // Nor can they be changed from this account.
    await expect(mod.untick('theirs')).rejects.toThrow(/Sign in/);
    await expect(mod.updateVisit('theirs', { description: 'x' })).rejects.toThrow(/Sign in/);
    // Signed out, the phone shows what it holds, as it does for hikes.
    journal.viewer.set(null);
    expect(get(mod.visibleVisits)).toHaveLength(2);
  });
});

describe('validVisitedOn', () => {
  const today = '2026-12-24';
  it('takes a year, a month and year, or a full date', () => {
    for (const ok of ['2019', '2019-07', '2019-07-14', '1900', '2024-02-29', '2026', '2026-12', '2026-12-24']) {
      expect(mod.validVisitedOn(ok, today), ok).toBe(true);
    }
  });
  it('refuses another shape, a date that never was, one before 1900 and one still to come', () => {
    for (const bad of ['', '19', '2019-7', '2019-13', '2019-00', '2026-02-30', '2023-02-29', '2019-07-14T10:00', 'July 2019',
      '1899', '2027', '2027-01', '2026-12-25', '2030-01-01']) {
      expect(mod.validVisitedOn(bad, today), bad).toBe(false);
    }
  });
  it('measures against today when not told otherwise', () => {
    expect(mod.validVisitedOn(String(new Date().getFullYear()))).toBe(true);
    expect(mod.validVisitedOn(String(new Date().getFullYear() + 1))).toBe(false);
  });
});
