import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hike } from '$lib/data/types';

let photos: typeof import('./store');
let journal: typeof import('$lib/journal/store');
let exp: typeof import('./export');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  journal = await import('$lib/journal/store');
  photos = await import('./store');
  exp = await import('./export');
  journal.hikes.set(new Map([['h1', hike('h1', { title: 'Tokai loop', date: '2026-12-21' })], ['h2', hike('h2', { title: '', routeId: 'lions-head', date: null })]]));
});

function hike(id: string, patch: Partial<Hike> = {}): Hike {
  return {
    id, routeId: null, title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: null,
    notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
    updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: null, pending: false, ...patch,
  };
}

const jpeg = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' });
const ready = (takenAt: string | null, ...b: number[]) => ({ full: jpeg(...b), thumb: jpeg(9), width: 4, height: 3, takenAt, place: null });

/** Names in a stored zip, from its central directory. */
async function names(zip: Blob): Promise<string[]> {
  const buf = new Uint8Array(await zip.arrayBuffer());
  const v = new DataView(buf.buffer);
  const out: string[] = [];
  for (let i = 0; i + 4 <= buf.length; i++) {
    if (v.getUint32(i, true) === 0x02014b50) {
      const len = v.getUint16(i + 28, true);
      out.push(new TextDecoder().decode(buf.subarray(i + 46, i + 46 + len)));
    }
  }
  return out;
}

async function file(zip: Blob, name: string): Promise<Uint8Array> {
  const buf = new Uint8Array(await zip.arrayBuffer());
  const v = new DataView(buf.buffer);
  const want = new TextEncoder().encode(name);
  for (let i = 0; i + 4 <= buf.length; i++) {
    if (v.getUint32(i, true) !== 0x04034b50) continue;
    const len = v.getUint16(i + 26, true);
    const size = v.getUint32(i + 18, true);
    const n = buf.subarray(i + 30, i + 30 + len);
    if (n.length === want.length && n.every((x, k) => x === want[k])) return buf.subarray(i + 30 + len, i + 30 + len + size);
  }
  throw new Error(`no ${name}`);
}

describe('collectPhotos', () => {
  it('exportsMinePlusJsonNotAnotherAccounts', async () => {
    journal.viewer.set('me');
    const mine = await photos.addPhoto('h1', ready('2026-12-21T07:14:03.000Z', 1, 2), { lon: 18.4, lat: -33.9, alongM: 12 });
    await photos.updatePhoto(mine.id, { description: 'Dam' });
    journal.viewer.set(null);
    const unowned = await photos.addPhoto('h2', ready(null, 3), null);
    journal.viewer.set('other');
    await photos.addPhoto('h1', ready(null, 4), null);
    journal.viewer.set('me');
    const gone = await photos.addPhoto('h1', ready(null, 5), null);
    await photos.applyServerPhoto(gone.id, (c) => c && { ...c, deleted: true });

    const out = await exp.collectPhotos('me', null);
    expect(out.count).toBe(2);
    expect(out.leftOut).toBe(0);
    expect((await names(out.zip)).sort()).toEqual(
      ['photos.json', `photos/2026-12-21-${mine.id}.jpg`, `photos/undated-${unowned.id}.jpg`].sort(),
    );
    expect([...(await file(out.zip, `photos/2026-12-21-${mine.id}.jpg`))]).toEqual([1, 2]);
    const listed = JSON.parse(new TextDecoder().decode(await file(out.zip, 'photos.json')));
    expect(listed).toContainEqual({
      id: mine.id, hike: 'Tokai loop', date: '2026-12-21', description: 'Dam', takenAt: '2026-12-21T07:14:03.000Z',
      pin: { lon: 18.4, lat: -33.9, alongM: 12 },
    });
    expect(listed.find((p: { id: string }) => p.id === unowned.id)).toMatchObject({ hike: 'lions-head', date: null, pin: null });
  });

  it('fetchesMissingFullsAndCountsFailures', async () => {
    journal.viewer.set('me');
    const a = await photos.addPhoto('h1', ready(null, 1), null);
    const b = await photos.addPhoto('h1', ready(null, 2), null);
    await photos.applyServerPhoto(a.id, (c) => c && { ...c, hasFull: false });
    await photos.applyServerPhoto(b.id, (c) => c && { ...c, hasFull: false });
    const ensure = vi.fn(async (id: string) => (id === a.id ? jpeg(7) : undefined));
    const out = await exp.collectPhotos('me', ensure);
    expect(ensure).toHaveBeenCalledTimes(2);
    expect(out.count).toBe(1);
    expect(out.leftOut).toBe(1);
    expect([...(await file(out.zip, `photos/2026-12-21-${a.id}.jpg`))]).toEqual([7]);

    const offline = await exp.collectPhotos('me', null);
    expect(offline.leftOut).toBe(2);
  });

  it('a failing ensure counts as left out, not a failed export', async () => {
    journal.viewer.set('me');
    const a = await photos.addPhoto('h1', ready(null, 1), null);
    await photos.applyServerPhoto(a.id, (c) => c && { ...c, hasFull: false });
    const out = await exp.collectPhotos('me', async () => { throw new Error('offline'); });
    expect(out).toMatchObject({ count: 0, leftOut: 1 });
  });

  it('holds the profile picture when there is one, and counts one it cannot fetch', async () => {
    const out = await exp.collectPhotos('me', null, async () => jpeg(8, 8));
    expect(await names(out.zip)).toContain('profile-picture.jpg');
    expect([...(await file(out.zip, 'profile-picture.jpg'))]).toEqual([8, 8]);
    expect(out.leftOut).toBe(0);
    const failed = await exp.collectPhotos('me', null, async () => { throw new Error('offline'); });
    expect(failed.leftOut).toBe(1);
  });
});
