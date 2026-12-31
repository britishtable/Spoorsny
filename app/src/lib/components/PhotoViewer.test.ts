import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { Hike } from '$lib/data/types';
import type { PreparedPhoto } from '$lib/photos/prepare';

const net = vi.hoisted(() => ({ offline: false }));
vi.mock('$lib/photos/sync', async (original) => {
  const { Offline } = await import('$lib/sync/errors');
  return {
    ...(await original<typeof import('$lib/photos/sync')>()),
    fullPhoto: async () => {
      if (net.offline) throw new Offline();
      return undefined;
    },
  };
});

import PhotoViewer from './PhotoViewer.svelte';
import * as photos from '$lib/photos/store';
import { replaceAll, viewer } from '$lib/journal/store';

const hike = { id: 'h1', routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: null,
  notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
  updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: null, pending: false } as Hike;
const jpeg = () => new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
const prepared = (takenAt: string): PreparedPhoto => ({ full: jpeg(), thumb: jpeg(), width: 4, height: 3, takenAt, place: null });

let list: photos.Photo[];
beforeEach(async () => {
  net.offline = false;
  globalThis.indexedDB = new IDBFactory();
  await photos.resetPhotosForTests();
  viewer.set(null);
  await replaceAll({ hikes: [hike], routeNotes: [] });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  await photos.addPhoto('h1', prepared('2026-12-21T06:00:00.000Z'), { lon: 18.4, lat: -33.9, alongM: 4210 });
  await photos.addPhoto('h1', prepared('2026-12-21T07:00:00.000Z'), null);
  await photos.addPhoto('h1', prepared('2026-12-21T08:00:00.000Z'), null);
  list = get(photos.photosOf('h1'));
});

const current = () => get(photos.photoRecords).find((p) => p.id === list[0].id)!;

describe('PhotoViewer', () => {
  it('opens on the start photo, as a modal dialog', async () => {
    render(PhotoViewer, { photos: list, startId: list[1].id, editable: false, onclose: () => {} });
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText('Photo 2 of 3')).toBeTruthy();
    expect(screen.getByText('Not pinned')).toBeTruthy();
  });

  it('moves with the buttons and the arrow keys', async () => {
    render(PhotoViewer, { photos: list, startId: list[0].id, editable: false, onclose: () => {} });
    expect(screen.getByText('Pinned on your line at 4.2 km')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
    expect(screen.getByText('Photo 2 of 3')).toBeTruthy();
    await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' });
    expect(screen.getByText('Photo 3 of 3')).toBeTruthy();
    await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' });
    await fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }));
    expect(screen.getByText('Photo 1 of 3')).toBeTruthy();
  });

  it('Escape closes it', async () => {
    const onclose = vi.fn();
    render(PhotoViewer, { photos: list, startId: list[0].id, editable: false, onclose });
    await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onclose).toHaveBeenCalled();
  });

  it('saves the description on change, and stops at 500', async () => {
    render(PhotoViewer, { photos: list, startId: list[0].id, editable: true, onclose: () => {} });
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    expect(box.placeholder).toBe('Say something about this photo');
    expect(box.maxLength).toBe(500);
    await fireEvent.input(box, { target: { value: 'x'.repeat(460) } });
    expect(screen.getByText('460 of 500')).toBeTruthy();
    await fireEvent.change(box, { target: { value: 'At the dam' } });
    await waitFor(() => expect(current().description).toBe('At the dam'));
  });

  it('shows the description as text when not editable', async () => {
    await photos.updatePhoto(list[0].id, { description: 'At the dam' });
    list = get(photos.photosOf('h1'));
    render(PhotoViewer, { photos: list, startId: list[0].id, editable: false, onclose: () => {} });
    expect(screen.getByText('At the dam')).toBeTruthy();
    expect(screen.queryByLabelText('Description')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove pin' })).toBeNull();
  });

  it('Remove pin clears it', async () => {
    render(PhotoViewer, { photos: list, startId: list[0].id, editable: true, onclose: () => {} });
    await fireEvent.click(screen.getByRole('button', { name: 'Remove pin' }));
    await waitFor(() => expect(current().pin).toBeNull());
  });

  it('Delete asks first', async () => {
    render(PhotoViewer, { photos: list, startId: list[0].id, editable: true, onclose: () => {} });
    await fireEvent.click(screen.getByRole('button', { name: 'Delete photo' }));
    expect(screen.getByText("Delete this photo? It's removed from your hike and your account.")).toBeTruthy();
    expect(current()).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(get(photos.photoRecords).find((p) => p.id === list[0].id)).toBeUndefined());
  });

  it('says it needs signal when the full photo is not here and there is none', async () => {
    await photos.applyServerPhoto(list[1].id, (c) => c && { ...c, hasFull: false });
    await photos.applyServerPhoto(list[1].id, (c) => c && { ...c, owner: 'me' });
    viewer.set('me');
    net.offline = true;
    render(PhotoViewer, { photos: get(photos.photosOf('h1')), startId: list[1].id, editable: false, onclose: () => {} });
    expect(await screen.findByText('This photo needs signal to open.')).toBeTruthy();
  });

  describe('with remote: someone else\u2019s photos', () => {
    const shared = (id: string, description = '', pin: [number, number] | null = null) =>
      ({ id, description, takenAt: null, pin, width: 640, height: 480, thumbUrl: `https://media.test/${id}-thumb` });
    const theirs = () => [shared('a', 'At the dam', [18.4, -33.9]), shared('b'), shared('c')];
    const stage = () => document.querySelector('.stage img') as HTMLImageElement | null;

    it('is read-only: no textarea, no delete, no Remove pin', async () => {
      const full = vi.fn(async (id: string) => `https://media.test/${id}-full`);
      render(PhotoViewer, { photos: theirs(), startId: 'a', editable: true, onclose: () => {}, remote: { full } });
      expect(screen.getByText('At the dam')).toBeTruthy();
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Delete photo' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Remove pin' })).toBeNull();
    });

    it('says a photo is pinned without how far along, and nothing when it is not', async () => {
      const full = vi.fn(async () => null);
      render(PhotoViewer, { photos: theirs(), startId: 'a', editable: false, onclose: () => {}, remote: { full } });
      expect(screen.getByText('Pinned on the line')).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/\d km/);
      expect(document.body.textContent).not.toContain('your line');
      await fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
      expect(screen.queryByText('Pinned on the line')).toBeNull();
      expect(screen.queryByText('Not pinned')).toBeNull();
    });

    it('shows the thumbnail until the full link arrives', async () => {
      let arrive: (u: string | null) => void = () => {};
      const full = vi.fn(() => new Promise<string | null>((r) => (arrive = r)));
      render(PhotoViewer, { photos: theirs(), startId: 'a', editable: false, onclose: () => {}, remote: { full } });
      await waitFor(() => expect(stage()?.getAttribute('src')).toBe('https://media.test/a-thumb'));
      arrive('https://media.test/a-full');
      await waitFor(() => expect(stage()?.getAttribute('src')).toBe('https://media.test/a-full'));
    });

    it('asks for the full link once per photo, and never reads the device\u2019s photo store', async () => {
      const full = vi.fn(async (id: string) => `https://media.test/${id}-full`);
      const blob = vi.spyOn(photos, 'photoBlob');
      render(PhotoViewer, { photos: theirs(), startId: 'a', editable: false, onclose: () => {}, remote: { full } });
      await waitFor(() => expect(stage()?.getAttribute('src')).toBe('https://media.test/a-full'));
      await fireEvent.click(screen.getByRole('button', { name: 'Next photo' }));
      await waitFor(() => expect(stage()?.getAttribute('src')).toBe('https://media.test/b-full'));
      await fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }));
      await waitFor(() => expect(stage()?.getAttribute('src')).toBe('https://media.test/a-full'));
      expect(full.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
      expect(blob).not.toHaveBeenCalled();
      expect(URL.createObjectURL).not.toHaveBeenCalled();
      blob.mockRestore();
    });

    it('keeps the thumbnail and says it needs signal when the full link cannot be had', async () => {
      const full = vi.fn(async () => { throw new Error('offline'); });
      render(PhotoViewer, { photos: theirs(), startId: 'a', editable: false, onclose: () => {}, remote: { full } });
      expect(await screen.findByText('This photo needs signal to open.')).toBeTruthy();
      expect(stage()?.getAttribute('src')).toBe('https://media.test/a-thumb');
    });

    it('Report photo calls report with the photo shown; without report there is no button', async () => {
      const report = vi.fn();
      const full = vi.fn(async () => null);
      const first = render(PhotoViewer, { photos: theirs(), startId: 'b', editable: false, onclose: () => {}, remote: { full, report } });
      await fireEvent.click(screen.getByRole('button', { name: 'Report photo' }));
      expect(report).toHaveBeenCalledWith('b');
      first.unmount();
      render(PhotoViewer, { photos: theirs(), startId: 'b', editable: false, onclose: () => {}, remote: { full } });
      expect(screen.queryByRole('button', { name: 'Report photo' })).toBeNull();
    });
  });
});
