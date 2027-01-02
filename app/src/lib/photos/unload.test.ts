import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const flag = vi.hoisted(() => ({ native: false }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return flag.native; } }));

let photos: typeof import('./store');
let unload: typeof import('./unload');
let journal: typeof import('$lib/journal/store');
let stop: (() => void) | null = null;

beforeEach(async () => {
  flag.native = false;
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  journal = await import('$lib/journal/store');
  photos = await import('./store');
  unload = await import('./unload');
  journal.viewer.set('me');
  await photos.loadPhotos();
});
afterEach(() => {
  stop?.();
  stop = null;
});

const jpeg = () => new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
const ready = { full: jpeg(), thumb: jpeg(), width: 1, height: 1, takenAt: null, place: null };
const leave = () => {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
};

describe('the website warns before closing while photos wait to upload', () => {
  it('blocks unloading only while the viewer has photos waiting', async () => {
    stop = unload.guardPhotoUploads();
    expect(leave()).toBe(false);
    const p = await photos.addPhoto('h1', ready, null);
    expect(leave()).toBe(true);
    await photos.applyServerPhoto(p.id, (c) => c && { ...c, uploaded: true, pending: false });
    expect(leave()).toBe(false);
  });

  it('a photo held at the free limit is not waiting for this page', async () => {
    stop = unload.guardPhotoUploads();
    const p = await photos.addPhoto('h1', ready, null);
    await photos.applyServerPhoto(p.id, (c) => c && { ...c, held: 'HIKE' });
    expect(leave()).toBe(false);
  });

  it("another account's waiting photos don't count", async () => {
    stop = unload.guardPhotoUploads();
    journal.viewer.set('other');
    await photos.addPhoto('h1', ready, null);
    journal.viewer.set('me');
    expect(leave()).toBe(false);
  });

  it('signed out, photos wait for an account rather than an upload: no warning', async () => {
    stop = unload.guardPhotoUploads();
    journal.viewer.set(null);
    await photos.addPhoto('h1', ready, null);
    expect(leave()).toBe(false);
  });

  it('does nothing in the app', async () => {
    flag.native = true;
    stop = unload.guardPhotoUploads();
    await photos.addPhoto('h1', ready, null);
    expect(leave()).toBe(false);
  });

  it('stops when torn down', async () => {
    stop = unload.guardPhotoUploads();
    await photos.addPhoto('h1', ready, null);
    stop();
    stop = null;
    expect(leave()).toBe(false);
  });
});
