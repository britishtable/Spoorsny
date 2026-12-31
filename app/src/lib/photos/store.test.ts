import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hike } from '$lib/data/types';
import type { PreparedPhoto } from './prepare';

let mod: typeof import('./store');
let journal: typeof import('$lib/journal/store');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  journal = await import('$lib/journal/store');
  mod = await import('./store');
  journal.viewer.set('me');
  journal.hikes.set(new Map([['h1', hike('h1')], ['h2', hike('h2')]]));
});

function hike(id: string, patch: Partial<Hike> = {}): Hike {
  return {
    id, routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-12-21',
    notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
    updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: 'me', pending: false, ...patch,
  };
}

const bytes = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' });

function prepared(takenAt: string | null = null): PreparedPhoto {
  return { full: bytes(1, 2, 3, 4), thumb: bytes(9, 8), width: 1600, height: 1200, takenAt, place: null };
}

const read = async (b: Blob | undefined) => (b ? [...new Uint8Array(await b.arrayBuffer())] : undefined);

describe('photos on the device', () => {
  it('addKeepsBlobsAndRecordAndSurvivesReload', async () => {
    const pin = { lon: 18.42, lat: -33.95, alongM: 120.5 };
    const p = await mod.addPhoto('h1', prepared('2026-12-21T07:00:00.000Z'), pin);
    expect(p).toMatchObject({
      hikeId: 'h1', description: '', pin, width: 1600, height: 1200, takenAt: '2026-12-21T07:00:00.000Z',
      deleted: false, owner: 'me', pending: true, uploaded: false, hasFull: true, hasThumb: true,
    });
    await mod.resetPhotosForTests();
    await mod.loadPhotos();
    expect(get(mod.photoRecords)).toEqual([p]);
    expect(await read(await mod.photoBlob(p.id, 'full'))).toEqual([1, 2, 3, 4]);
    expect(await read(await mod.photoBlob(p.id, 'thumb'))).toEqual([9, 8]);
    expect((await mod.photoBlob(p.id, 'full'))!.type).toBe('image/jpeg');
  });

  it('photosOfOrdersByTakenAtThenAdded', async () => {
    let clock = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1000));
    const late = await mod.addPhoto('h1', prepared('2026-12-21T09:00:00.000Z'), null);
    const unknown1 = await mod.addPhoto('h1', prepared(null), null);
    const early = await mod.addPhoto('h1', prepared('2026-12-21T07:00:00.000Z'), null);
    const unknown2 = await mod.addPhoto('h1', prepared(null), null);
    await mod.addPhoto('h2', prepared(null), null);
    expect(get(mod.photosOf('h1')).map((p) => p.id)).toEqual([early.id, late.id, unknown1.id, unknown2.id]);
    vi.restoreAllMocks();
  });

  it('photosOfHidesOtherAccountsAndDeletedHikes', async () => {
    const mine = await mod.addPhoto('h1', prepared(), null);
    journal.viewer.set('other');
    const theirs = await mod.addPhoto('h1', prepared(), null);
    journal.viewer.set('me');
    expect(get(mod.photosOf('h1')).map((p) => p.id)).toEqual([mine.id]);
    // Signed out, an account's photos show, read-only, as tracks do.
    journal.viewer.set(null);
    expect(get(mod.photosOf('h1')).map((p) => p.id).sort()).toEqual([mine.id, theirs.id].sort());
    journal.viewer.set('me');
    journal.hikes.set(new Map([['h1', hike('h1', { deleted: true })]]));
    expect(get(mod.photosOf('h1'))).toEqual([]);
    journal.hikes.set(new Map());
    expect(get(mod.photosOf('h1'))).toEqual([]);
  });

  it('refuses the photo past the limit, with nothing written', async () => {
    mod.photoLimit.set(3);
    for (let i = 0; i < 3; i++) await mod.addPhoto('h1', prepared(), null);
    const err = await mod.addPhoto('h1', prepared(), null).catch((e) => e);
    expect(err).toBeInstanceOf(mod.PhotoLimitError);
    expect(err.message).toBe("You've added 3 photos, the most for a hike.");
    expect(get(mod.photoRecords)).toHaveLength(3);
    // Another hike has its own count.
    await mod.addPhoto('h2', prepared(), null);
  });

  it('starts at the free limit of 20', async () => {
    expect(get(mod.photoLimit)).toBe(20);
    expect(mod.FREE_PHOTOS_PER_HIKE).toBe(20);
  });

  it('descriptionIsCutTo500', async () => {
    const p = await mod.addPhoto('h1', prepared(), null);
    await mod.updatePhoto(p.id, { description: 'x'.repeat(600) });
    expect(get(mod.photoRecords)[0].description).toHaveLength(mod.PHOTO_DESCRIPTION_MAX);
    expect(mod.PHOTO_DESCRIPTION_MAX).toBe(500);
  });

  it('updateMarksPendingAndNotifies', async () => {
    const p = await mod.addPhoto('h1', prepared(), { lon: 1, lat: 2, alongM: 3 });
    await mod.applyServerPhoto(p.id, (c) => c && { ...c, pending: false, uploaded: true, syncError: 'old' });
    const heard = vi.fn();
    mod.onPhotoWrite(heard);
    journal.setClockForTests(() => '2026-12-22T10:00:00.000Z');
    await mod.updatePhoto(p.id, { pin: null });
    journal.setClockForTests(null);
    const after = get(mod.photoRecords)[0];
    expect(after).toMatchObject({ pin: null, pending: true, uploaded: true, updatedAt: '2026-12-22T10:00:00.000Z' });
    expect(after.syncError).toBeUndefined();
    expect(heard).toHaveBeenCalledOnce();
  });

  it('deleteNeverUploadedIsGoneAtOnce', async () => {
    const p = await mod.addPhoto('h1', prepared(), null);
    await mod.deletePhoto(p.id);
    expect(get(mod.photoRecords)).toEqual([]);
    expect(await mod.photoBlob(p.id, 'full')).toBeUndefined();
  });

  it('deleteUploadedLeavesATombstoneWithoutBlobs', async () => {
    const p = await mod.addPhoto('h1', prepared(), null);
    await mod.updatePhoto(p.id, { description: 'Lovely' });
    await mod.applyServerPhoto(p.id, (c) => c && { ...c, pending: false, uploaded: true });
    await mod.deletePhoto(p.id);
    const [t] = get(mod.photoRecords);
    expect(t).toMatchObject({ id: p.id, deleted: true, pending: true, description: '', hasFull: false, hasThumb: false });
    expect(await mod.photoBlob(p.id, 'full')).toBeUndefined();
    expect(await mod.photoBlob(p.id, 'thumb')).toBeUndefined();
    expect(get(mod.photosOf('h1'))).toEqual([]);
  });

  it('lockedPhotoCannotBeChanged', async () => {
    const p = await mod.addPhoto('h1', prepared(), null);
    journal.viewer.set('other');
    await expect(mod.updatePhoto(p.id, { description: 'mine now' })).rejects.toThrow(
      'Sign in to change photos saved to your account.',
    );
    await expect(mod.deletePhoto(p.id)).rejects.toThrow(mod.LockedPhotoError);
    expect(mod.photoLocked(p, 'other')).toBe(true);
    expect(mod.photoLocked(p, 'me')).toBe(false);
    expect(mod.photoLocked({ ...p, owner: null }, 'other')).toBe(false);
  });

  it('putPhotoBlob keeps a downloaded size and marks it', async () => {
    const p = await mod.addPhoto('h1', prepared(), null);
    await mod.applyServerPhoto(p.id, (c) => c && { ...c, hasFull: false });
    await mod.putPhotoBlob(p.id, 'full', bytes(7));
    expect(get(mod.photoRecords)[0].hasFull).toBe(true);
    expect(await read(await mod.photoBlob(p.id, 'full'))).toEqual([7]);
  });

  it('applyServerPhoto returning null removes the record and its blobs', async () => {
    const p = await mod.addPhoto('h1', prepared(), null);
    await mod.applyServerPhoto(p.id, () => null);
    expect(get(mod.photoRecords)).toEqual([]);
    expect(await mod.photoBlob(p.id, 'thumb')).toBeUndefined();
  });
});
