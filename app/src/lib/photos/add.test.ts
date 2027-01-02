import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedTrack } from '$lib/tracks/store';
import type { PreparedPhoto } from './prepare';

let add: typeof import('./add');
let store: typeof import('./store');
let prep: typeof import('./prepare');

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  store = await import('./store');
  prep = await import('./prepare');
  add = await import('./add');
});

const jpeg = () => new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
const file = (name: string) => new File([new Uint8Array([1])], name, { type: 'image/jpeg' });
const prepared = (takenAt: string | null = null): PreparedPhoto => ({
  full: jpeg(), thumb: jpeg(), width: 1600, height: 1200, takenAt, place: null,
});

const T0 = Date.parse('2026-12-21T07:00:00.000Z');
const track = {
  id: 't1',
  segments: [[[18.42, -33.95, null, T0], [18.42, -33.949, null, T0 + 600_000]]],
} as unknown as SavedTrack;

describe('addPhotos', () => {
  it('addsOneAtATimeAndReportsFailures', async () => {
    let inFlight = 0;
    let calls = 0;
    const fake = vi.fn(async () => {
      inFlight++;
      expect(inFlight).toBe(1);
      calls++;
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      if (calls === 2) throw new prep.PhotoError(prep.CANT_OPEN);
      return prepared();
    });
    const files = Array.from({ length: 20 }, (_, i) => file(`IMG_${i}.jpg`));
    const progress: number[] = [];
    store.photoLimit.set(100);
    const result = await add.addPhotos({ hikeId: 'h1' }, files, null, (p) => progress.push(p.done), fake);
    expect(result.added).toBe(19);
    expect(result.failed).toEqual([{ name: 'IMG_1.jpg', reason: prep.CANT_OPEN }]);
    expect(progress).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(get(store.photoRecords)).toHaveLength(19);
  });

  it('pinsAgainstTheTrack', async () => {
    const fake = async () => prepared('2026-12-21T07:05:00.000Z');
    await add.addPhotos({ hikeId: 'h1' }, [file('a.jpg')], track, undefined, fake);
    await add.addPhotos({ hikeId: 'h2' }, [file('b.jpg')], null, undefined, fake);
    const [a, b] = get(store.photoRecords);
    expect(a.pin).not.toBeNull();
    expect(a.pin!.alongM).toBeGreaterThan(50);
    expect(b.pin).toBeNull();
  });

  it('stopsAtTheLimit', async () => {
    for (let i = 0; i < 18; i++) await store.addPhoto('h1', prepared(), null);
    const fake = vi.fn(async () => prepared());
    const result = await add.addPhotos({ hikeId: 'h1' }, ['1', '2', '3', '4', '5'].map((n) => file(`${n}.jpg`)), null, undefined, fake);
    expect(result.added).toBe(2);
    expect(result.failed).toHaveLength(3);
    expect(result.failed[0]).toEqual({ name: '3.jpg', reason: "You've added 20 photos, the most for a hike." });
    // Nothing is prepared once the hike is full.
    expect(fake).toHaveBeenCalledTimes(2);
  });

  it('an unexpected failure gets a plain reason', async () => {
    const fake = async () => {
      throw new Error('DOMException: quota');
    };
    const result = await add.addPhotos({ hikeId: 'h1' }, [file('x.jpg')], null, undefined, fake);
    expect(result.failed).toEqual([{ name: 'x.jpg', reason: "Couldn't add this photo. Try again." }]);
  });

  it('a photo taken outside an end that the hiker moved is not pinned at that end', async () => {
    const fake = async () => prepared('2026-12-21T07:15:00.000Z');
    await add.addPhotos({ hikeId: 'h1' }, [file('a.jpg')], track, undefined, fake);
    await add.addPhotos({ hikeId: 'h2' }, [file('b.jpg')], track, undefined, fake, { from: null, to: T0 + 600_000 });
    await add.addPhotos({ hikeId: 'h3' }, [file('c.jpg')], track, undefined, fake, { from: T0, to: null });
    const [a, b, c] = get(store.photoRecords);
    expect(a.pin).not.toBeNull();
    expect(b.pin).toBeNull();
    expect(c.pin).not.toBeNull();
  });

  it('a visit parent adds unpinned photos, whatever track is given', async () => {
    const fake = async () => ({ ...prepared('2026-12-21T07:05:00.000Z'), place: { lon: 18.42, lat: -33.9495 } });
    const result = await add.addPhotos({ visitId: 'v1' }, [file('a.jpg')], track, undefined, fake);
    expect(result).toEqual({ added: 1, failed: [] });
    const [p] = get(store.photoRecords);
    expect(p).toMatchObject({ hikeId: null, visitId: 'v1', pin: null });
    expect(get(store.photosOfVisit('v1'))).toHaveLength(1);
  });

  it('a visit stops at the limit, in the words for a place', async () => {
    for (let i = 0; i < 19; i++) await store.addPhoto({ visitId: 'v1' }, prepared(), null);
    // Photos on a hike don't count against the place.
    await store.addPhoto('h1', prepared(), null);
    const fake = vi.fn(async () => prepared());
    const result = await add.addPhotos({ visitId: 'v1' }, [file('1.jpg'), file('2.jpg')], null, undefined, fake);
    expect(result.added).toBe(1);
    expect(result.failed).toEqual([{ name: '2.jpg', reason: 'A place can have at most 20 photos.' }]);
    expect(fake).toHaveBeenCalledTimes(1);
  });
});
