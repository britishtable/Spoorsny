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
    const result = await add.addPhotos('h1', files, null, (p) => progress.push(p.done), fake);
    expect(result.added).toBe(19);
    expect(result.failed).toEqual([{ name: 'IMG_1.jpg', reason: prep.CANT_OPEN }]);
    expect(progress).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(get(store.photoRecords)).toHaveLength(19);
  });

  it('pinsAgainstTheTrack', async () => {
    const fake = async () => prepared('2026-12-21T07:05:00.000Z');
    await add.addPhotos('h1', [file('a.jpg')], track, undefined, fake);
    await add.addPhotos('h2', [file('b.jpg')], null, undefined, fake);
    const [a, b] = get(store.photoRecords);
    expect(a.pin).not.toBeNull();
    expect(a.pin!.alongM).toBeGreaterThan(50);
    expect(b.pin).toBeNull();
  });

  it('stopsAtTheLimit', async () => {
    for (let i = 0; i < 18; i++) await store.addPhoto('h1', prepared(), null);
    const fake = vi.fn(async () => prepared());
    const result = await add.addPhotos('h1', ['1', '2', '3', '4', '5'].map((n) => file(`${n}.jpg`)), null, undefined, fake);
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
    const result = await add.addPhotos('h1', [file('x.jpg')], null, undefined, fake);
    expect(result.failed).toEqual([{ name: 'x.jpg', reason: "Couldn't add this photo. Try again." }]);
  });
});
